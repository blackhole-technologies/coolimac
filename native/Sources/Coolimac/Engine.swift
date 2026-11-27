// The part that fetches a repository and runs it directly on this Mac, with no machine under it.
// A plain web page is shown from its files. A Node project runs as a Mac program inside macOS's own sandbox
// (sandbox-exec): it can read and write its own folder, cannot read anything else under /Users, cannot write
// anywhere else, and cannot connect to this Mac's own services. The same rules as src/native.ts in the web app.
import Foundation

extension URL {
    /// The path with every link resolved, as the system itself sees it (so /tmp becomes /private/tmp).
    /// Foundation's own version drops the /private prefix, which the seal must not do.
    var realPath: URL {
        guard let resolved = realpath(path, nil) else { return self }
        defer { free(resolved) }
        return URL(fileURLWithPath: String(cString: resolved))
    }
}

enum RunKind: String { case page, node }

enum Plan {
    case run(RunKind, why: String)
    case cannot(String)
}

struct RepoRef {
    let owner: String
    let repo: String
    let branch: String?
    let directory: String  // "" for the top of the repository

    /// Reads `owner/repo`, a github.com address, or one that points at a branch and folder (…/tree/<branch>/<folder>).
    static func parse(_ input: String) -> RepoRef? {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        for prefix in ["https://", "http://", "www.", "github.com/"] where text.hasPrefix(prefix) { text.removeFirst(prefix.count) }
        if let cut = text.firstIndex(where: { $0 == "?" || $0 == "#" }) { text = String(text[..<cut]) }
        var parts = text.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        guard parts.count >= 2 else { return nil }
        let owner = parts.removeFirst()
        var repo = parts.removeFirst()
        if repo.hasSuffix(".git") { repo.removeLast(4) }
        let nameOK: (String) -> Bool = { s in !s.isEmpty && s != "." && s != ".." && s.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" || $0 == "." } && s.unicodeScalars.allSatisfy { $0.isASCII } }
        guard nameOK(owner), nameOK(repo), !owner.hasPrefix("-") else { return nil }
        var branch: String?
        var directory = ""
        if !parts.isEmpty {
            guard parts.removeFirst() == "tree", !parts.isEmpty else { return nil }
            branch = parts.removeFirst()
            guard !parts.contains("..") else { return nil }
            directory = parts.joined(separator: "/")
        }
        return RepoRef(owner: owner, repo: repo, branch: branch, directory: directory)
    }
}

enum EngineError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let m) = self { return m }; return nil }
}

struct Engine {
    /// Each trial has a folder of its own here: its files in `src`, plus its output and its seal.
    static var trialsRoot: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("Coolimac/trials", isDirectory: true)
    }

    /// What can run directly on a Mac, from the names of the files at the top of the repository.
    static func choosePlan(files: [String]) -> Plan {
        let has: (String) -> Bool = { files.contains($0) }
        if has("package.json") { return .run(.node, why: "A Node project (package.json). It runs as a Mac program, sealed by macOS.") }
        if has("index.html") { return .run(.page, why: "A plain web page (index.html). Its files are shown as they are.") }
        if has("requirements.txt") || has("pyproject.toml") || has("Cargo.toml") || has("go.mod") {
            return .cannot("It is a Python, Rust or Go project. Running those directly on the Mac is not built yet.")
        }
        if has("Dockerfile") || ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"].contains(where: has) {
            return .cannot("It only says how to run in Docker, which needs a Linux machine. This app does not use one.")
        }
        return .cannot("There is no web page or project file at the top of this repository, so there is no known way to run it.")
    }

    static func topFiles(of folder: URL) -> [String] {
        let items = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isRegularFileKey])) ?? []
        return items.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }.map { $0.lastPathComponent }
    }

    // MARK: GitHub

    struct Facts { let branch: String; let licence: String? }

    static func facts(_ ref: RepoRef) async throws -> Facts {
        var request = URLRequest(url: URL(string: "https://api.github.com/repos/\(ref.owner)/\(ref.repo)")!)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("Coolimac", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { throw EngineError.message("GitHub has no public repository at that address.") }
        if status == 403 || status == 429 { throw EngineError.message("GitHub is limiting how often this Mac may ask. Try again in a while.") }
        guard status == 200, let json = try JSONSerialization.jsonObject(with: data) as? [String: Any], let branch = json["default_branch"] as? String else {
            throw EngineError.message("GitHub answered \(status).")
        }
        let licence = (json["license"] as? [String: Any])?["spdx_id"] as? String
        return Facts(branch: ref.branch ?? branch, licence: licence)
    }

    /// Downloads the repository's files at one branch into `<trial>/src`. Nothing in them is run.
    static func download(_ ref: RepoRef, branch: String, into trial: URL) async throws {
        let src = trial.appendingPathComponent("src", isDirectory: true)
        try FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
        let encoded = branch.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? branch
        let url = URL(string: "https://codeload.github.com/\(ref.owner)/\(ref.repo)/tar.gz/refs/heads/\(encoded)")!
        let (file, response) = try await URLSession.shared.download(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw EngineError.message("GitHub would not give the download for that branch.") }
        // bsdtar refuses absolute paths and `..` unless told otherwise.
        let tar = Process()
        tar.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
        tar.arguments = ["-xzf", file.path, "-C", src.path, "--strip-components", "1"]
        try tar.run()
        tar.waitUntilExit()
        guard tar.terminationStatus == 0 else { throw EngineError.message("The download could not be unpacked.") }
    }

    // MARK: the seal

    /// Where Node is on this Mac (bin/, lib/), with links resolved, found through the user's login shell.
    static func nodeHome() -> URL? {
        let which = Process()
        which.executableURL = URL(fileURLWithPath: "/bin/zsh")
        which.arguments = ["-lic", "command -v node"]
        let pipe = Pipe()
        which.standardOutput = pipe
        which.standardError = Pipe()
        guard (try? which.run()) != nil else { return nil }
        which.waitUntilExit()
        let found = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .split(separator: "\n").last.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
        guard found.hasPrefix("/"), FileManager.default.isExecutableFile(atPath: found) else { return nil }
        return URL(fileURLWithPath: found).realPath.deletingLastPathComponent().deletingLastPathComponent()
    }

    /// The seal, as a macOS sandbox profile. What a sealed program cannot do:
    /// - read anything under /Users or /Volumes, or other programs' temporary files, except its own folder and Node;
    /// - write anywhere except its own folder;
    /// - talk to the Mac's own services (the clipboard, launching other apps, the screen, the keychain, settings,
    ///   background jobs): every such request is refused except the few a program needs to run at all;
    /// - see or signal other programs;
    /// - make any outgoing connection except to the app's proxy (Egress), which passes only public internet addresses.
    /// It may listen on its own port. Later rules win over earlier ones. The same text as src/native.ts writes.
    static func sealProfile(trial: URL, nodeHome: URL, proxyPort: Int) -> String {
        let quoted: (String) -> String = { "\"" + $0.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\"" }
        // Node walks down from the top of the disk to find itself and its program, so it must be able to see that
        // each folder on the way exists (their names only, never what is in them).
        var ancestors: [String] = []
        for start in [trial, nodeHome] {
            var p = start.deletingLastPathComponent()
            while p.path != "/" && !p.path.isEmpty { if !ancestors.contains(p.path) { ancestors.append(p.path) }; p = p.deletingLastPathComponent() }
        }
        return [
            "(version 1)",
            "(allow default)",
            "(deny file-read* (subpath \"/Users\") (subpath \"/Volumes\") (subpath \"/private/tmp\") (subpath \"/private/var/folders\") (subpath \"/private/var/tmp\") (subpath \"/Library/Keychains\") (subpath \"/private/var/db/dslocal\"))",
            "(allow file-read-metadata \(ancestors.map { "(literal \(quoted($0)))" }.joined(separator: " ")))",
            "(allow file-read* (subpath \(quoted(trial.path))) (subpath \(quoted(nodeHome.path))))",
            "(deny file-write* (subpath \"/\"))",
            "(allow file-write* (subpath \(quoted(trial.path))) (literal \"/dev/null\") (literal \"/dev/stdout\") (literal \"/dev/stderr\") (literal \"/dev/tty\") (literal \"/dev/dtracehelper\"))",
            "(deny mach-lookup)",
            "(allow mach-lookup (global-name \"com.apple.system.opendirectoryd.libinfo\") (global-name \"com.apple.system.notification_center\") (global-name \"com.apple.logd\") (global-name \"com.apple.system.logger\") (global-name \"com.apple.diagnosticd\"))",
            "(deny appleevent-send)",
            "(deny signal (target others))",
            "(deny process-info* (target others))",
            "(deny network-outbound)",
            "(allow network-outbound (remote ip \"localhost:\(proxyPort)\"))",
            "",
        ].joined(separator: "\n")
    }

    static func freePort() -> Int {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        addr.sin_port = 0
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, len) } }
        _ = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) } }
        return Int(UInt16(bigEndian: addr.sin_port))
    }

    /// True once something accepts a connection on the port.
    static func answers(port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        addr.sin_port = UInt16(port).bigEndian
        return withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } } == 0
    }

    struct Started { let process: Process; let port: Int; let log: URL }

    /// Installs and starts a Node project inside the seal. `folder` is the project's folder inside `<trial>/src`.
    static func startNode(trial: URL, folder: URL, onOutput: @escaping (String) -> Void) throws -> Started {
        guard let home = nodeHome() else { throw EngineError.message("Node was not found on this Mac. Install Node, then try again.") }
        let real = trial.realPath
        let src = folder.realPath
        guard src.path == real.appendingPathComponent("src").path || src.path.hasPrefix(real.appendingPathComponent("src").path + "/") else {
            throw EngineError.message("That folder is not inside the repository.")
        }
        let fm = FileManager.default
        for d in ["home", "tmp", "npm-cache"] { try fm.createDirectory(at: real.appendingPathComponent(d), withIntermediateDirectories: true) }
        let proxy = try Egress.start()
        let profile = real.appendingPathComponent("seal.sb")
        try sealProfile(trial: real, nodeHome: home, proxyPort: proxy).write(to: profile, atomically: true, encoding: .utf8)
        let log = real.appendingPathComponent("output.log")
        fm.createFile(atPath: log.path, contents: nil)

        let packageData = try Data(contentsOf: src.appendingPathComponent("package.json"))
        let package = (try? JSONSerialization.jsonObject(with: packageData)) as? [String: Any] ?? [:]
        let scripts = package["scripts"] as? [String: String] ?? [:]
        let start: String
        if scripts["start"] != nil { start = "npm start" }
        else if let main = package["main"] as? String { start = "node '\(main.replacingOccurrences(of: "'", with: "'\\''"))'" }
        else if fm.fileExists(atPath: src.appendingPathComponent("server.js").path) { start = "node server.js" }
        else if fm.fileExists(atPath: src.appendingPathComponent("index.js").path) { start = "node index.js" }
        else { throw EngineError.message("Its package.json has no start script, so there is nothing to start.") }
        let build = scripts["build"] != nil ? " && npm run build" : ""
        let port = freePort()
        let command = "echo '[installing]' && npm install --no-audit --no-fund\(build) && echo '[starting on port \(port)]' && exec \(start)"

        // perl gives the program a session of its own, so stopping it stops everything it started.
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/perl")
        process.arguments = ["-e", "use POSIX; POSIX::setsid(); exec @ARGV or die $!;", "/usr/bin/sandbox-exec", "-f", profile.path, "/bin/sh", "-c", command]
        process.currentDirectoryURL = src
        process.environment = [
            "PATH": "\(home.appendingPathComponent("bin").path):/usr/bin:/bin",
            "HOME": real.appendingPathComponent("home").path,
            "TMPDIR": real.appendingPathComponent("tmp").path,
            "npm_config_cache": real.appendingPathComponent("npm-cache").path,
            "PORT": String(port), "HOST": "127.0.0.1", "NODE_ENV": "production", "CI": "true",
            // Package managers and most programs reach the internet through the app's proxy with these.
            "HTTP_PROXY": "http://127.0.0.1:\(proxy)", "HTTPS_PROXY": "http://127.0.0.1:\(proxy)", "http_proxy": "http://127.0.0.1:\(proxy)", "https_proxy": "http://127.0.0.1:\(proxy)",
            "ALL_PROXY": "http://127.0.0.1:\(proxy)", "npm_config_proxy": "http://127.0.0.1:\(proxy)", "npm_config_https_proxy": "http://127.0.0.1:\(proxy)",
            "NODE_USE_ENV_PROXY": "1", "NO_PROXY": "", "no_proxy": "",
        ]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        process.standardInput = FileHandle.nullDevice
        let handle = try FileHandle(forWritingTo: log)
        pipe.fileHandleForReading.readabilityHandler = { h in
            let data = h.availableData
            if data.isEmpty { h.readabilityHandler = nil; try? handle.close(); return }
            handle.write(data)
            if let text = String(data: data, encoding: .utf8) { onOutput(text) }
        }
        try process.run()
        return Started(process: process, port: port, log: log)
    }

    /// Stops a sealed program and everything it started.
    static func stop(_ process: Process) {
        guard process.isRunning else { return }
        kill(-process.processIdentifier, SIGKILL)
        kill(process.processIdentifier, SIGKILL)
    }

    /// Removes one trial's folder. Only a folder directly inside this app's own trials folder is ever removed.
    static func removeFolder(of trialID: String) {
        guard !trialID.isEmpty, trialID.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else { return }
        let dir = trialsRoot.appendingPathComponent(trialID, isDirectory: true)
        guard dir.deletingLastPathComponent().standardizedFileURL.path == trialsRoot.standardizedFileURL.path else { return }
        try? FileManager.default.removeItem(at: dir)
    }
}
