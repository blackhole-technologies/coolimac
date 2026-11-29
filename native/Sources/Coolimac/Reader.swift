// Reading a repository's code before it runs, in the Mac app.
//
// The reading itself is the web app's own (src/reader/): the app carries a built copy of it
// (Resources/reader/read.mjs, made by scripts/build-native.ts) and runs it with Node, so there is one copy of the
// rules, one way of remembering, and one set of questions for the AI, shared by both apps. What is here is only
// the calling of it and the card it gives back.
//
// The owner, 28 November 2026: "An ai checks every line of code that is installed. Security is not based on a
// database of code, it is based on assessing the current code before it runs."
import Foundation

/// What a person is shown before a repository runs (src/reader/index.ts: Card). Only what the window shows is read.
struct ReadingCard: Decodable {
    struct Own: Decodable { var files: Int; var lines: Int; var given_to_ai: Int; var left_out: Int }
    struct Packages: Decodable { var total: Int; var lines: Int; var remembered: Int; var read_now: Int; var read_by_ai: Int; var waiting_for_ai: Int; var compiled: Int; var with_install_scripts: Int }
    /// ok: go on. warn: go on, with a warning. stop: held for the person to decide.
    var level: String
    var covers: String
    var says: String?
    var does: String?
    var matches: Bool?
    var reasons: [String]
    var hosts: [String]
    var ai: String
    var seconds: Double
    var own: Own
    var packages: Packages
    /// The card as a few plain lines.
    var lines: [String]

    var stopped: Bool { level == "stop" }
    var headline: String {
        switch level {
        case "ok": return "Read before running: nothing stood in the way"
        case "stop": return "Read before running: stopped"
        default: return "Read before running: a warning"
        }
    }
}

enum Reader {
    /// Whether an AI reads as well as the rules. On unless the person switches it off in the app's menu.
    static var aiOn: Bool {
        get { UserDefaults.standard.object(forKey: "readerAI") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "readerAI") }
    }

    /// Where the app's copy of the reader is.
    static var folder: URL { (Bundle.main.resourceURL ?? URL(fileURLWithPath: "/")).appendingPathComponent("reader").realPath }
    /// Where the reader keeps what it has read (its memory by fingerprint), beside the app's other data.
    static var data: URL { Engine.trialsRoot.deletingLastPathComponent() }

    /// Reads a trial's code and gives the card; nil when the reading could not be done (no Node on this Mac, or
    /// the reader failed), which the caller says and does not treat as a verdict: the seal still protects.
    /// `covers` is "own" before anything is installed, "installed" once packages are there.
    static func read(trial: URL, project: URL, covers: String, repo: String, description: String?) async -> (card: ReadingCard?, problem: String?) {
        let program = folder.appendingPathComponent("read.mjs")
        guard FileManager.default.fileExists(atPath: program.path) else { return (nil, "this copy of the app was built without the reader") }
        guard let node = Engine.toolPath("node") else { return (nil, "reading needs Node, which is not installed on this Mac") }
        var arguments = [program.path, "--data", data.path, "--trial", trial.realPath.path, "--project", project.realPath.path, "--covers", covers, "--repo", repo, "--ai", aiOn ? "on" : "off"]
        if let description, !description.isEmpty { arguments += ["--description", description] }
        return await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: node)
                process.arguments = arguments
                // The reader runs as the app does, with the app's own environment: Claude, which it asks, needs the
                // person's own settings to answer (found on 28 November: given only a path and a home folder, the real
                // Claude could not be asked at all). The reading of the files themselves is still done inside the
                // trial's seal, with an environment made from nothing (src/reader/index.ts).
                var environment = ProcessInfo.processInfo.environment
                environment["PATH"] = "\(URL(fileURLWithPath: node).deletingLastPathComponent().path):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + (environment["PATH"] ?? "")
                environment["HOME"] = NSHomeDirectory()
                environment["NODE_NO_WARNINGS"] = "1"
                environment["COOLIMAC_READER_SCAN"] = folder.appendingPathComponent("scan.mjs").path
                process.environment = environment
                let out = Pipe(); let err = Pipe()
                process.standardOutput = out; process.standardError = err; process.standardInput = FileHandle.nullDevice
                do { try process.run() } catch { done.resume(returning: (nil, "the reader could not be started")); return }
                // Read to the end before waiting, so a long card never fills the pipe and stalls the reader.
                let data = out.fileHandleForReading.readDataToEndOfFile()
                let problem = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                process.waitUntilExit()
                guard process.terminationStatus == 0, let card = try? JSONDecoder().decode(ReadingCard.self, from: data) else {
                    done.resume(returning: (nil, problem.split(separator: "\n").last.map(String.init) ?? "the reader gave no result")); return
                }
                done.resume(returning: (card, nil))
            }
        }
    }
}

/// Two decisions of the trial flow that the Mac app asks of the web app's own code (src/guard-cli.ts, carried in
/// the app as Resources/reader/guard.mjs), so that both apps decide them the same way from one copy:
/// installing with pnpm in place of npm, and working out another way to run a repository that did not start.
enum Guard {
    /// Asks the carried program one question as JSON and gives its answer; nil when it could not be asked.
    private static func ask(_ request: [String: Any]) async -> [String: Any]? {
        let program = Reader.folder.appendingPathComponent("guard.mjs")
        guard FileManager.default.fileExists(atPath: program.path), let node = Engine.toolPath("node"),
              let body = try? JSONSerialization.data(withJSONObject: request) else { return nil }
        return await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: node)
                process.arguments = [program.path]
                var environment = ProcessInfo.processInfo.environment
                environment["PATH"] = "\(URL(fileURLWithPath: node).deletingLastPathComponent().path):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + (environment["PATH"] ?? "")
                environment["HOME"] = NSHomeDirectory()
                environment["NODE_NO_WARNINGS"] = "1"
                process.environment = environment
                let input = Pipe(); let out = Pipe()
                process.standardInput = input; process.standardOutput = out; process.standardError = FileHandle.nullDevice
                do { try process.run() } catch { done.resume(returning: nil); return }
                input.fileHandleForWriting.write(body)
                try? input.fileHandleForWriting.close()
                let data = out.fileHandleForReading.readDataToEndOfFile()
                process.waitUntilExit()
                done.resume(returning: process.terminationStatus == 0 ? (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] : nil)
            }
        }
    }

    /// The plan with npm's install swapped for pnpm's, where pnpm is on this Mac. The plan as it was when that cannot be asked.
    static func withPnpm(_ plan: RunPlan) async -> RunPlan {
        guard let answer = await ask(["do": "plan", "plan": plan.json]), let changed = answer["plan"],
              let data = try? JSONSerialization.data(withJSONObject: changed), let swapped = try? JSONDecoder().decode(RunPlan.self, from: data) else { return plan }
        return swapped
    }

    /// How to fetch a plan's packages with their install scripts held back, and what then runs those scripts; nil
    /// where the package tool is not known to do both (or the question could not be asked).
    static func prefetch(_ plan: RunPlan, project: URL) async -> (fetch: String, finish: String?)? {
        guard let answer = await ask(["do": "prefetch", "plan": plan.json, "project": project.realPath.path]), let p = answer["prefetch"] as? [String: Any], let fetch = p["fetch"] as? String else { return nil }
        return (fetch, p["finish"] as? String)
    }

    /// A repository's setup, read from its files, its plan and the reading of its code (src/setup.ts): the names its
    /// space lets through, and one plain sentence for its card. Nil when it could not be asked.
    static func setup(_ plan: RunPlan, project: URL, hosts: [String], granted: [String]) async -> (names: [String], line: String)? {
        guard let a = await ask(["do": "setup", "plan": plan.json, "project": project.realPath.path, "hosts": hosts, "granted": granted]),
              let names = a["names"] as? [String], let line = a["line"] as? String else { return nil }
        return (names, line)
    }

    /// Where a trial has connected while running (its door's record, Egress.asked), set against what the reading of
    /// its code expected: one plain sentence when it asked for a name nobody expected, nil when it did not.
    static func seen(_ asked: [[String: Any]], read: [String]) async -> String? {
        guard !asked.isEmpty, let answer = await ask(["do": "seen", "asked": asked, "read": read]) else { return nil }
        return answer["line"] as? String
    }

    /// The cause of a failed run in plain words, and where another way could cure it, one changed way of installing and starting it.
    struct Repair { var cause: String; var id = ""; var change: (reason: String, install: String?, start: String?, kind: String?, tools: [String])?; var none: String? }
    static func repair(repo: String, plan: RunPlan, log: String, ended: String, tried: [[String: Any]], project: URL) async -> Repair? {
        guard let a = await ask(["do": "repair", "data": Reader.data.path, "repo": repo, "plan": plan.json, "log": log, "ended": ended, "tried": tried, "project": project.realPath.path, "ai": Reader.aiOn]),
              let cause = a["cause"] as? String else { return nil }
        if let c = a["change"] as? [String: Any] {
            return Repair(cause: cause, id: a["id"] as? String ?? "", change: (c["reason"] as? String ?? "Another way of running it.", c["install"] as? String, c["start"] as? String, c["kind"] as? String, c["tools"] as? [String] ?? plan.tools), none: nil)
        }
        return Repair(cause: cause, id: a["id"] as? String ?? "", change: nil, none: (a["refused"] as? String) ?? (a["giveUp"] as? String))
    }
}

/// The bridge that lets a repository the person allows use their Claude in place of an OpenAI or Anthropic key:
/// the web app's own (src/bridge/), carried in the app as Resources/reader/bridge.mjs and started with Node, one for
/// each repository, on a port its seal lets that repository (and no other) reach, with a token made for it.
enum Bridge {
    private static let lock = NSLock()
    private static var bridges: [String: (process: Process, port: Int, token: String)] = [:]

    /// The bridge of a repository's folder, if one is running.
    static func running(_ folder: URL) -> (port: Int, token: String)? {
        lock.lock(); defer { lock.unlock() }
        guard let b = bridges[folder.realPath.path], b.process.isRunning else { return nil }
        return (b.port, b.token)
    }
    /// Starts the bridge for a repository's folder; nil when it could not be started (no Node, or it did not answer).
    static func start(_ folder: URL) -> (port: Int, token: String)? {
        if let b = running(folder) { return b }
        let program = Reader.folder.appendingPathComponent("bridge.mjs")
        guard FileManager.default.fileExists(atPath: program.path), let node = Engine.toolPath("node") else { return nil }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [program.path, "--data", Reader.data.path]
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = "\(URL(fileURLWithPath: node).deletingLastPathComponent().path):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + (environment["PATH"] ?? "")
        environment["NODE_NO_WARNINGS"] = "1"
        process.environment = environment
        let input = Pipe(); let out = Pipe()
        process.standardInput = input; process.standardOutput = out; process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return nil }
        // Its first line says where it listens.
        var line = Data()
        while !line.contains(10) { let d = out.fileHandleForReading.availableData; if d.isEmpty { break }; line.append(d) }
        guard let first = String(data: line, encoding: .utf8)?.split(separator: "\n").first, let json = try? JSONSerialization.jsonObject(with: Data(first.utf8)) as? [String: Any],
              let port = json["port"] as? Int, let token = json["token"] as? String else { process.terminate(); return nil }
        lock.lock(); bridges[folder.realPath.path] = (process, port, token); _ = input; lock.unlock()
        return (port, token)
    }
    /// Stops a repository's bridge.
    static func stop(_ folder: URL) {
        lock.lock(); let b = bridges.removeValue(forKey: folder.realPath.path); lock.unlock()
        b?.process.terminate()
    }
    /// What the repository's programs are told, so the usual OpenAI and Anthropic libraries reach the bridge (as src/bridge/index.ts: bridgeEnv).
    static func env(_ b: (port: Int, token: String)) -> [String: String] {
        let url = "http://127.0.0.1:\(b.port)"
        return ["OPENAI_API_KEY": b.token, "ANTHROPIC_API_KEY": b.token, "ANTHROPIC_AUTH_TOKEN": b.token, "OPENAI_BASE_URL": "\(url)/v1", "OPENAI_API_BASE": "\(url)/v1", "ANTHROPIC_BASE_URL": url,
                "COOLIMAC_BRIDGE_URL": url, "COOLIMAC_BRIDGE_TOKEN": b.token, "NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost"]
    }
}
