// The part that fetches a repository and runs it directly on this Mac, with no machine under it.
// A plain web page is shown from its files. Anything else is a Mac program started inside macOS's own sandbox
// (sandbox-exec): see `sealProfile` for what the seal refuses. How to run a given repository is decided in
// Detect.swift. The same rules as src/native.ts in the web app.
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

    // MARK: GitHub

    /// Where GitHub answers questions and hands out downloads. The proof scripts point these at a stand-in on this
    /// Mac; nothing else changes them.
    static var githubApi: String { ProcessInfo.processInfo.environment["COOLIMAC_GITHUB_API"] ?? "https://api.github.com" }
    static var githubDownloads: String { ProcessInfo.processInfo.environment["COOLIMAC_GITHUB_DOWNLOADS"] ?? "https://codeload.github.com" }

    struct Facts { let branch: String; let licence: String?; var description: String? = nil }

    static func facts(_ ref: RepoRef) async throws -> Facts {
        var request = URLRequest(url: URL(string: "\(githubApi)/repos/\(ref.owner)/\(ref.repo)")!)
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
        return Facts(branch: ref.branch ?? branch, licence: licence, description: json["description"] as? String)
    }

    /// Downloads the repository's files at one branch into `<trial>/src`. Nothing in them is run.
    static func download(_ ref: RepoRef, branch: String, into trial: URL) async throws {
        let src = trial.appendingPathComponent("src", isDirectory: true)
        try FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
        let encoded = branch.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? branch
        let url = URL(string: "\(githubDownloads)/\(ref.owner)/\(ref.repo)/tar.gz/refs/heads/\(encoded)")!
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

    // MARK: the programs on this Mac a repository may need

    private static let home = FileManager.default.homeDirectoryForCurrentUser.path

    /// Where Node is on this Mac, found once through the user's login shell (a version manager keeps it out of the usual places).
    private static let shellNodeDir: String? = {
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
        return URL(fileURLWithPath: found).deletingLastPathComponent().path
    }()

    private static var search: [String] {
        var dirs = ["/opt/homebrew/bin", "/usr/local/bin", "\(home)/.cargo/bin", "\(home)/.bun/bin", "\(home)/.deno/bin", "\(home)/.local/bin", "/usr/bin", "/bin"]
        if let node = ProcessInfo.processInfo.environment["COOLIMAC_NODE_DIR"] ?? shellNodeDir { dirs.insert(node, at: 0) }
        return dirs
    }

    /// Where a program is on this Mac, or nil.
    static func toolPath(_ name: String) -> String? {
        guard !name.isEmpty, name.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "." || $0 == "_" || $0 == "-" }) else { return nil }
        for d in search {
            var isDir: ObjCBool = false
            let p = "\(d)/\(name)"
            if FileManager.default.fileExists(atPath: p, isDirectory: &isDir), !isDir.boolValue { return p }
        }
        return nil
    }

    /// Whether a program is on this Mac. COOLIMAC_TOOLS (a comma-separated list) pins the answer, for the parity test.
    static func installed(_ name: String) -> Bool {
        if let pinned = ProcessInfo.processInfo.environment["COOLIMAC_TOOLS"] { return pinned.split(separator: ",").map(String.init).contains(name) }
        return toolPath(name) != nil
    }

    /// The folders under the home folder a sealed program must be able to read to run these programs. Never the
    /// whole of a tool's home: `~/.cargo` holds a login token.
    static func toolFolders(_ tools: [String]) -> [String] {
        var out = Set<String>()
        var seen = Set<String>()
        for t in ["node"] + tools where seen.insert(t).inserted {
            guard let p = toolPath(t) else { continue }
            let real = URL(fileURLWithPath: p).realPath.path
            if real.hasPrefix(home + "/") {
                let parent = URL(fileURLWithPath: real).deletingLastPathComponent()
                out.insert(t == "node" ? parent.deletingLastPathComponent().path : parent.path)
            }
            let dir = URL(fileURLWithPath: p).deletingLastPathComponent().path
            if p != real && dir.hasPrefix(home + "/") { out.insert(dir) }
            if t == "cargo" && FileManager.default.fileExists(atPath: "\(home)/.rustup") { out.insert(URL(fileURLWithPath: "\(home)/.rustup").realPath.path) }
        }
        return out.sorted()
    }

    // MARK: the seal

    /// The seal, as a macOS sandbox profile. What a sealed program cannot do:
    /// - read anything under /Users or /Volumes, or other programs' temporary files, except its own folder and the
    ///   programs it needs (`readable`);
    /// - write anywhere except its own folder;
    /// - talk to the Mac's own services (the clipboard, launching other apps, the screen, the keychain, settings,
    ///   background jobs): every such request is refused except the few a program needs to run at all;
    /// - see or signal other programs;
    /// - make any outgoing connection except to the app's proxy (Egress), which passes only public internet addresses.
    /// What the seal cannot do: stop a program from listening on every network address (tested: no sandbox rule
    /// does). Node and Python programs are made to listen on this Mac only by `loopbackHooks`; for any other
    /// program `listening` reports when it listens more widely, and the trial says so.
    /// Later rules win over earlier ones. The same text as src/native.ts writes.
    static func sealProfile(trial: URL, proxyPort: Int, readable: [String], writable: [String] = []) -> String {
        let quoted: (String) -> String = { "\"" + $0.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\"" }
        // A program walks down from the top of the disk to find itself, so it must be able to see that each folder
        // on the way exists (their names only, never what is in them).
        var ancestors: [String] = []
        for start in [trial.path] + readable + writable {
            var p = URL(fileURLWithPath: start).deletingLastPathComponent()
            while p.path != "/" && !p.path.isEmpty { if !ancestors.contains(p.path) { ancestors.append(p.path) }; p = p.deletingLastPathComponent() }
        }
        return [
            "(version 1)",
            "(allow default)",
            "(deny file-read* (subpath \"/Users\") (subpath \"/Volumes\") (subpath \"/private/tmp\") (subpath \"/private/var/folders\") (subpath \"/private/var/tmp\") (subpath \"/Library/Keychains\") (subpath \"/private/var/db/dslocal\"))",
            "(allow file-read-metadata \(ancestors.map { "(literal \(quoted($0)))" }.joined(separator: " ")))",
            "(allow file-read* (subpath \(quoted(trial.path)))\((readable + writable).map { " (subpath \(quoted($0)))" }.joined()))",
            "(deny file-write* (subpath \"/\"))",
            "(allow file-write* (subpath \(quoted(trial.path)))\(writable.map { " (subpath \(quoted($0)))" }.joined()) (literal \"/dev/null\") (literal \"/dev/stdout\") (literal \"/dev/stderr\") (literal \"/dev/tty\") (literal \"/dev/dtracehelper\"))",
            "(deny mach-lookup)",
            "(allow mach-lookup (global-name \"com.apple.system.opendirectoryd.libinfo\") (global-name \"com.apple.system.notification_center\") (global-name \"com.apple.logd\") (global-name \"com.apple.system.logger\") (global-name \"com.apple.diagnosticd\") (global-name \"com.apple.trustd\") (global-name \"com.apple.trustd.agent\"))",
            "(deny appleevent-send)",
            "(deny signal (target others))",
            "(deny process-info* (target others))",
            "(deny network-outbound)",
            "(allow network-outbound (remote ip \"localhost:\(proxyPort)\"))",
            "",
        ].joined(separator: "\n")
    }

    /// Everything a sealed program is given: where its tools are, a home and caches of its own inside its folder,
    /// its port, and the proxy.
    static func sealedEnv(trial: URL, tools: [String], port: Int, proxy: Int) -> [String: String] {
        var bins: [String] = []
        for t in ["node"] + tools { if let p = toolPath(t) { let d = URL(fileURLWithPath: p).deletingLastPathComponent().realPath.path; if !bins.contains(d) { bins.append(d) } } }
        let inside: (String) -> String = { trial.appendingPathComponent($0).path }
        let proxyURL = "http://127.0.0.1:\(proxy)"
        var env: [String: String] = [
            "PATH": (bins + ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]).joined(separator: ":"),
            "HOME": inside("home"), "TMPDIR": inside("tmp"), "XDG_CACHE_HOME": inside("cache"), "XDG_CONFIG_HOME": inside("home/.config"), "XDG_DATA_HOME": inside("home/.local/share"),
            "PORT": String(port), "HOST": "127.0.0.1", "CI": "true", "TERM": "xterm-256color", "LANG": "en_US.UTF-8",
            "npm_config_cache": inside("cache/npm"), "npm_config_update_notifier": "false", "COREPACK_HOME": inside("cache/corepack"),
            "BUN_INSTALL_CACHE_DIR": inside("cache/bun"), "DENO_DIR": inside("cache/deno"), "NEXT_TELEMETRY_DISABLED": "1", "ASTRO_TELEMETRY_DISABLED": "1",
            "PIP_CACHE_DIR": inside("cache/pip"), "PIP_DISABLE_PIP_VERSION_CHECK": "1", "UV_CACHE_DIR": inside("cache/uv"), "PYTHONUNBUFFERED": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "GOPATH": inside("cache/go"), "GOCACHE": inside("cache/go-build"), "GOMODCACHE": inside("cache/go/pkg/mod"), "GOFLAGS": "-mod=mod", "GOTOOLCHAIN": "local",
            "CARGO_HOME": inside("cache/cargo"), "CARGO_TERM_COLOR": "never",
            // Package managers and most programs reach the internet through the app's proxy with these.
            "HTTP_PROXY": proxyURL, "HTTPS_PROXY": proxyURL, "http_proxy": proxyURL, "https_proxy": proxyURL, "ALL_PROXY": proxyURL,
            "npm_config_proxy": proxyURL, "npm_config_https_proxy": proxyURL, "NODE_USE_ENV_PROXY": "1", "NO_PROXY": "", "no_proxy": "",
        ]
        if tools.contains("cargo") && FileManager.default.fileExists(atPath: "\(home)/.rustup") { env["RUSTUP_HOME"] = URL(fileURLWithPath: "\(home)/.rustup").realPath.path }
        if tools.contains("pnpm") { env["npm_config_store_dir"] = inside("cache/pnpm-store") }
        return env
    }

    /// Two small files written into a trial's folder that make Node and Python programs listen on this Mac only
    /// (127.0.0.1) when they ask for every address. They are the app's own; nothing of the repository.
    private static let nodeHook = """
    import net from 'node:net';
    const wide = (h) => h === undefined || h === null || h === '' || h === '0.0.0.0' || h === '::' || h === '::0';
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (...args) {
      const a = args[0];
      if (a && typeof a === 'object' && !('path' in a) && !('fd' in a) && !('handle' in a)) { if (wide(a.host)) args[0] = { ...a, host: '127.0.0.1' }; }
      else if (typeof a === 'number' || (typeof a === 'string' && /^\\d+$/.test(a))) {
        if (typeof args[1] === 'string') { if (wide(args[1])) args[1] = '127.0.0.1'; }
        else args.splice(1, 0, '127.0.0.1');
      }
      return listen.apply(this, args);
    };

    """
    private static let pythonHook = """
    import socket as _s
    _bind = _s.socket.bind
    def _loopback(self, address):
        if self.family == _s.AF_INET and isinstance(address, tuple) and address[0] in ('', '0.0.0.0'):
            address = ('127.0.0.1',) + tuple(address[1:])
        elif self.family == _s.AF_INET6 and isinstance(address, tuple) and address[0] in ('', '::'):
            address = ('::1',) + tuple(address[1:])
        return _bind(self, address)
    _s.socket.bind = _loopback

    """
    private static func loopbackHooks(_ real: URL) throws -> [String: String] {
        let dir = real.appendingPathComponent("hooks")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try nodeHook.write(to: dir.appendingPathComponent("loopback.mjs"), atomically: true, encoding: .utf8)
        try pythonHook.write(to: dir.appendingPathComponent("sitecustomize.py"), atomically: true, encoding: .utf8)
        // As a file address, so a space in the folder's name ("Application Support") does not split the setting in two.
        return ["NODE_OPTIONS": "--import=\(dir.appendingPathComponent("loopback.mjs").absoluteString)", "PYTHONPATH": dir.path]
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
    private static func reaches4(_ port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        addr.sin_port = UInt16(port).bigEndian
        return withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } } == 0
    }
    private static func reaches6(_ port: Int) -> Bool {
        let fd = socket(AF_INET6, SOCK_STREAM, 0)
        defer { close(fd) }
        var addr = sockaddr_in6()
        addr.sin6_family = sa_family_t(AF_INET6)
        addr.sin6_addr = in6addr_loopback
        addr.sin6_port = UInt16(port).bigEndian
        return withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in6>.size)) } } == 0
    }
    /// The name to reach a port on this Mac by, or nil when nothing answers there. A program may listen on the Mac's
    /// IPv4 loopback address (127.0.0.1) or only on its IPv6 one (::1, which is what "localhost" means to a Vite dev
    /// server started without a host): both are tried, and the second is reached as `localhost`.
    static func pageHost(port: Int) -> String? { reaches4(port) ? "127.0.0.1" : reaches6(port) ? "localhost" : nil }
    static func answers(port: Int) -> Bool { pageHost(port: port) != nil }

    struct Started { let process: Process; let port: Int; let log: URL }

    /// The app's own program that serves a project to the browser tab (built from src/tab/server.ts into the app).
    static var tabFolder: URL { (Bundle.main.resourceURL ?? URL(fileURLWithPath: "/")).appendingPathComponent("tab").realPath }
    /// The one store of packages shared by every repository run in the browser tab. It is kept between runs.
    static var tabStore: URL {
        let d = trialsRoot.deletingLastPathComponent().appendingPathComponent("packages", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d.realPath
    }

    /// Whether anything has a connection open to a port on this Mac right now.
    static func inUse(port: Int) -> Bool {
        let lsof = Process()
        lsof.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        lsof.arguments = ["-nP", "-iTCP:\(port)", "-sTCP:ESTABLISHED", "-t"]
        let pipe = Pipe()
        lsof.standardOutput = pipe
        lsof.standardError = Pipe()
        guard (try? lsof.run()) != nil else { return true }
        let text = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        lsof.waitUntilExit()
        return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    /// The longest one typed command may run. COOLIMAC_RUN_SECONDS sets it.
    static var runSeconds: TimeInterval { ProcessInfo.processInfo.environment["COOLIMAC_RUN_SECONDS"].flatMap { Double($0) } ?? 600 }

    /// How long a running program may go unused before it is put to sleep. COOLIMAC_SLEEP_MINUTES sets it; 0 means never.
    static var sleepAfter: TimeInterval {
        let minutes = ProcessInfo.processInfo.environment["COOLIMAC_SLEEP_MINUTES"].flatMap { Double($0) } ?? 20
        return minutes >= 0 ? minutes * 60 : 20 * 60
    }

    /// The Pythons `uv` has fetched for projects that need one this Mac does not have, shared by every trial.
    static var pythonStore: URL {
        let d = trialsRoot.deletingLastPathComponent().appendingPathComponent("pythons", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d.realPath
    }

    private static func prepare(trial: URL, tools: [String], tab: Bool = false) throws -> (real: URL, profile: URL, proxy: Int) {
        let proxy = try Egress.start()
        let real = trial.realPath
        for d in ["home", "tmp", "cache"] { try FileManager.default.createDirectory(at: real.appendingPathComponent(d), withIntermediateDirectories: true) }
        let profile = real.appendingPathComponent("seal.sb")
        // uv fetches the Python a project needs once, into a folder every trial shares.
        try sealProfile(trial: real, proxyPort: proxy, readable: toolFolders(tools) + (tab ? [tabFolder.path] : []), writable: (tab ? [tabStore.path] : []) + (tools.contains("uv") ? [pythonStore.path] : [])).write(to: profile, atomically: true, encoding: .utf8)
        return (real, profile, proxy)
    }

    private static func projectFolder(_ real: URL, _ folder: URL) throws -> URL {
        let src = folder.realPath
        let top = real.appendingPathComponent("src").path
        guard src.path == top || src.path.hasPrefix(top + "/") else { throw EngineError.message("That folder is not inside the repository.") }
        return src
    }

    /// Starts a shell command inside the seal, in the project's folder. Its output is appended to `<trial>/output.log`
    /// and handed to `onOutput`. perl gives it a session of its own, so stopping it stops everything it started.
    static func runSealed(trial: URL, folder: URL, tools: [String], command: String, tab: Bool = false, onOutput: @escaping (String) -> Void) throws -> Started {
        let (real, profile, proxy) = try prepare(trial: trial, tools: tools, tab: tab)
        let src = try projectFolder(real, folder)
        let port = freePort()
        let log = real.appendingPathComponent("output.log")
        if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/perl")
        process.arguments = ["-e", "use POSIX; POSIX::setsid(); exec @ARGV or die $!;", "/usr/bin/sandbox-exec", "-f", profile.path, "/bin/sh", "-c", command]
        process.currentDirectoryURL = src
        var environment = sealedEnv(trial: real, tools: tools, port: port, proxy: proxy).merging(try loopbackHooks(real)) { $1 }
        if tools.contains("uv") { environment["UV_PYTHON_INSTALL_DIR"] = pythonStore.path }
        // A database of its own (compiler's SQLite pen database): a file in the trial's folder that the program
        // is told about the way compiler tells a pen, once the person has given the repository one.
        let db = real.appendingPathComponent("data/app.db")
        if FileManager.default.fileExists(atPath: db.path) { environment["DATABASE_URL"] = "file:\(db.path)"; environment["SQLITE_PATH"] = db.path }
        if tab { environment["COOLIMAC_TAB_SERVER"] = tabFolder.appendingPathComponent("server.mjs").path; environment["COOLIMAC_TAB_STORE"] = tabStore.path }
        process.environment = environment
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        process.standardInput = FileHandle.nullDevice
        let handle = try FileHandle(forWritingTo: log)
        handle.seekToEndOfFile()
        pipe.fileHandleForReading.readabilityHandler = { h in
            let data = h.availableData
            if data.isEmpty { h.readabilityHandler = nil; try? handle.close(); return }
            handle.write(data)
            if let text = String(data: data, encoding: .utf8) { onOutput(text) }
        }
        try process.run()
        return Started(process: process, port: port, log: log)
    }

    /// Runs a plan's install step and then its start command, inside the seal. `installOnly` stops after installing
    /// (a page that has to be built, or a tool).
    static func startProgram(trial: URL, folder: URL, plan: RunPlan, installOnly: Bool, onOutput: @escaping (String) -> Void) throws -> Started {
        var steps: [String] = []
        if let install = plan.install { steps.append("echo \"[installing]\" && \(install)") }
        if !installOnly, let start = plan.start { steps.append("echo \"[starting]\" && \(start)") }
        if steps.isEmpty { steps.append("true") }
        return try runSealed(trial: trial, folder: folder, tools: plan.tools, command: steps.joined(separator: " && "), tab: plan.kind == "tab", onOutput: onOutput)
    }

    /// What the program and everything it started are listening on, read from outside the seal: each port, and
    /// whether it listens on every network address (reachable by other devices) or on this Mac only.
    static func listening(_ process: Process) -> [(port: Int, wide: Bool)] {
        let lsof = Process()
        lsof.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        lsof.arguments = ["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-g", String(process.processIdentifier), "-Fn"]
        let pipe = Pipe()
        lsof.standardOutput = pipe
        lsof.standardError = Pipe()
        guard (try? lsof.run()) != nil else { return [] }
        let text = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        lsof.waitUntilExit()
        var found: [Int: Bool] = [:]
        for line in text.split(separator: "\n") where line.hasPrefix("n") {
            guard let colon = line.lastIndex(of: ":"), let port = Int(line[line.index(after: colon)...]) else { continue }
            let host = String(line[line.index(after: line.startIndex)..<colon])
            let local = host == "127.0.0.1" || host == "[::1]" || host == "localhost"
            found[port] = (found[port] ?? false) || !local
        }
        return found.map { (port: $0.key, wide: $0.value) }.sorted { $0.port < $1.port }
    }

    /// The memory, in megabytes, used right now by the program and everything it started (read from outside the seal).
    static func memoryMb(_ process: Process) -> Int {
        let ps = Process()
        ps.executableURL = URL(fileURLWithPath: "/bin/ps")
        ps.arguments = ["-o", "rss=", "-g", String(process.processIdentifier)]
        let pipe = Pipe()
        ps.standardOutput = pipe
        ps.standardError = Pipe()
        guard (try? ps.run()) != nil else { return 0 }
        let text = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        ps.waitUntilExit()
        return text.split(separator: "\n").reduce(0) { $0 + (Int($1.trimmingCharacters(in: .whitespaces)) ?? 0) } / 1024
    }

    /// The most memory one trial may use before it is stopped. COOLIMAC_MAX_MEMORY_MB changes it.
    static var memoryLimitMb: Int {
        if let n = ProcessInfo.processInfo.environment["COOLIMAC_MAX_MEMORY_MB"].flatMap(Int.init), n >= 64 { return n }
        return 4096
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
        // Some tools leave folders nobody may write to (Go's package cache), which cannot be deleted as they are:
        // every folder inside is made writable first.
        if let walk = FileManager.default.enumerator(at: dir, includingPropertiesForKeys: [.isDirectoryKey], options: []) {
            for case let item as URL in walk where (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
                try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: item.path)
            }
        }
        try? FileManager.default.removeItem(at: dir)
    }
}
