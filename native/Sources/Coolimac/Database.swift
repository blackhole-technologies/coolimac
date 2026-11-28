// A Postgres or MySQL database of a tried repository's own, run in Docker beside it (compiler's pen databases).
// The owner allowed Docker for these on 28 November 2026. It listens on this Mac only, on a port the Mac chooses;
// it has one database and one user, both called `pen`, with a password made for it. (The same as the web app's.)
import Foundation
import SwiftUI

struct ServedDatabase: Codable {
    var kind: String          // postgres | mysql
    var container: String
    var port: Int
    var password: String
    /// What the repository's program is told: DATABASE_URL and the usual names for that kind.
    var env: [String: String]
}

enum Databases {
    static let names = ["sqlite": "SQLite", "postgres": "Postgres", "mysql": "MySQL"]
    static func file(_ trial: URL) -> URL { trial.appendingPathComponent("data/database.json") }
    static func served(_ trial: URL) -> ServedDatabase? { (try? Data(contentsOf: file(trial))).flatMap { try? JSONDecoder().decode(ServedDatabase.self, from: $0) } }

    private static var binary: String? { ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"].first { FileManager.default.isExecutableFile(atPath: $0) } }
    /// Runs Docker's own command-line tool and gives what it printed (both streams together).
    static func docker(_ args: [String], input: String? = nil) -> (code: Int32, out: String) {
        guard let binary else { return (127, "Docker is not installed on this Mac.") }
        let p = Process(); let out = Pipe(); let into = Pipe()
        p.executableURL = URL(fileURLWithPath: binary)
        p.arguments = args
        p.standardOutput = out; p.standardError = out; p.standardInput = into
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = (env["PATH"] ?? "/usr/bin:/bin") + ":/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin"
        p.environment = env
        guard (try? p.run()) != nil else { return (127, "Docker could not be started.") }
        if let input { into.fileHandleForWriting.write(Data(input.utf8)) }
        try? into.fileHandleForWriting.close()
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return (p.terminationStatus, String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
    }
    static var dockerRuns: Bool { docker(["version", "--format", "{{.Server.Version}}"]).code == 0 }

    /// Stops and deletes a trial's database container, and what is in it.
    static func drop(_ trial: URL) {
        guard let s = served(trial), s.container.range(of: "^coolimac-mac-db-[a-z0-9]+$", options: .regularExpression) != nil else { return }
        _ = docker(["rm", "-f", "-v", s.container])
    }
    /// Deletes every database container this app made: none of them belongs to anything once the app has closed.
    static func dropAll() {
        guard binary != nil else { return }
        let ids = docker(["ps", "-aq", "--filter", "label=coolimac=mac-database"])
        guard ids.code == 0, !ids.out.isEmpty else { return }
        _ = docker(["rm", "-f", "-v"] + ids.out.split(separator: "\n").map(String.init))
    }

    /// Starts the database and waits until its own client can ask it something. Takes a while the first time, when
    /// Docker downloads the database itself.
    static func start(id: String, kind: String) throws -> ServedDatabase {
        guard dockerRuns else { throw EngineError.message("Docker is not running on this Mac, and a Postgres or MySQL database needs it. Start Docker, or use SQLite, which needs nothing.") }
        let container = "coolimac-mac-db-" + String(id.replacingOccurrences(of: "-", with: "").prefix(16))
        let password = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
        _ = docker(["rm", "-f", "-v", container])
        let run = kind == "postgres"
            ? ["run", "-d", "--name", container, "--label", "coolimac=mac-database", "-e", "POSTGRES_USER=pen", "-e", "POSTGRES_PASSWORD=\(password)", "-e", "POSTGRES_DB=pen", "-p", "127.0.0.1::5432", "--memory", "512m", "postgres:17-alpine"]
            : ["run", "-d", "--name", container, "--label", "coolimac=mac-database", "-e", "MYSQL_DATABASE=pen", "-e", "MYSQL_USER=pen", "-e", "MYSQL_PASSWORD=\(password)", "-e", "MYSQL_ROOT_PASSWORD=\(password)", "-p", "127.0.0.1::3306", "--memory", "1g", "mysql:8"]
        let started = docker(run)
        guard started.code == 0 else { throw EngineError.message("Docker could not start the database: \(started.out.split(separator: "\n").last ?? "")") }
        let shown = docker(["port", container, kind == "postgres" ? "5432/tcp" : "3306/tcp"]).out
        guard let port = shown.split(separator: "\n").first.flatMap({ $0.split(separator: ":").last }).flatMap({ Int($0) }) else {
            _ = docker(["rm", "-f", "-v", container]); throw EngineError.message("The database started, but its port could not be read.")
        }
        let ask = kind == "postgres" ? ["exec", container, "pg_isready", "-U", "pen", "-d", "pen", "-h", "127.0.0.1"] : ["exec", "-e", "MYSQL_PWD=\(password)", container, "mysql", "-upen", "-h127.0.0.1", "-e", "select 1", "pen"]
        var ready = false
        for _ in 0..<90 where !ready { ready = docker(ask).code == 0; if !ready { Thread.sleep(forTimeInterval: 1) } }
        guard ready else { _ = docker(["rm", "-f", "-v", container]); throw EngineError.message("The database did not become ready within a minute and a half.") }
        let env: [String: String] = kind == "postgres"
            ? ["DATABASE_URL": "postgres://pen:\(password)@127.0.0.1:\(port)/pen", "PGHOST": "127.0.0.1", "PGPORT": String(port), "PGUSER": "pen", "PGPASSWORD": password, "PGDATABASE": "pen"]
            : ["DATABASE_URL": "mysql://pen:\(password)@127.0.0.1:\(port)/pen", "MYSQL_HOST": "127.0.0.1", "MYSQL_PORT": String(port), "MYSQL_USER": "pen", "MYSQL_PASSWORD": password, "MYSQL_DATABASE": "pen"]
        return ServedDatabase(kind: kind, container: container, port: port, password: password, env: env)
    }
    /// Runs SQL against the database with its own client, inside its container.
    static func query(_ s: ServedDatabase, _ sql: String) -> (output: String, code: Int32) {
        let r = s.kind == "postgres"
            ? docker(["exec", "-i", "-e", "PGPASSWORD=\(s.password)", s.container, "psql", "-X", "-q", "-U", "pen", "-d", "pen", "-h", "127.0.0.1", "-v", "ON_ERROR_STOP=1"], input: sql)
            : docker(["exec", "-i", "-e", "MYSQL_PWD=\(s.password)", s.container, "mysql", "-upen", "-h127.0.0.1", "--table", "pen"], input: sql)
        return (String(r.out.suffix(100_000)), r.code)
    }
}

/// A window to ask a trial's Postgres or MySQL database something.
@MainActor
enum DatabaseWindow {
    private static var windows: [String: NSWindow] = [:]
    static func open(_ store: TrialStore, _ trial: Trial) {
        if let w = windows[trial.id] { w.close() }
        guard let root = store.trialFolder(trial.id), let served = Databases.served(root) else { return }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 420), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        w.title = "\(Databases.names[served.kind] ?? served.kind) database of \(trial.repo)"
        w.contentView = NSHostingView(rootView: DatabaseView(served: served))
        w.isReleasedWhenClosed = false
        w.center()
        w.makeKeyAndOrderFront(nil)
        windows[trial.id] = w
    }
}

struct DatabaseView: View {
    let served: ServedDatabase
    @State private var sql = "select version();"
    @State private var output = ""
    @State private var asking = false
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("It runs in Docker on this Mac. It has one database and one user, both called pen. The repository's program is told where it is through DATABASE_URL.").font(.callout).foregroundStyle(.secondary)
            TextEditor(text: $sql).font(.system(.body, design: .monospaced)).frame(minHeight: 70, maxHeight: 110).border(Color.secondary.opacity(0.3))
                .accessibilityLabel("SQL").accessibilityIdentifier("database-sql")
            Button(asking ? "Asking…" : "Ask") {
                asking = true
                let s = served, q = sql
                Task.detached { let r = Databases.query(s, q); await MainActor.run { output = r.output.isEmpty ? "(nothing came back)" : r.output; asking = false } }
            }.disabled(asking).accessibilityLabel("Ask the database").accessibilityIdentifier("database-ask")
            ScrollView { Text(output).font(.system(.callout, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                .accessibilityIdentifier("database-output")
        }
        .padding(12)
        .frame(minWidth: 520, minHeight: 320)
    }
}
