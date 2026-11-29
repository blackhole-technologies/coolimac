// The part that fetches a repository and runs it directly on this Mac, with no machine under it.
// A plain web page is shown from its files. Anything else is a Mac program started inside macOS's own sandbox
// (sandbox-exec): see `sealProfile` for what the seal refuses. How to run a given repository is decided in
// Detect.swift. The same rules as src/native.ts in the web app.
import Foundation
import CryptoKit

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
        // A check names a data folder of its own (COOLIMAC_DATA), so that starting the app for a check never touches
        // the person's own repositories: the app clears its trials folder each time it starts.
        if let named = ProcessInfo.processInfo.environment["COOLIMAC_DATA"], !named.isEmpty { return URL(fileURLWithPath: named, isDirectory: true).appendingPathComponent("trials", isDirectory: true) }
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

    /// A download has no git history, and some builds ask git for it: the folder is given one commit of its own that
    /// names the version, with none of the owner's git settings (no hooks, no signing). (The same as the web app.)
    static func gitHistory(_ src: URL, _ name: String, _ version: String?) {
        guard !FileManager.default.fileExists(atPath: src.appendingPathComponent(".git").path) else { return }
        let env = ["PATH": "/usr/bin:/bin", "HOME": src.path, "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_AUTHOR_NAME": "Coolimac", "GIT_AUTHOR_EMAIL": "coolimac@localhost", "GIT_COMMITTER_NAME": "Coolimac", "GIT_COMMITTER_EMAIL": "coolimac@localhost"]
        func git(_ args: [String]) -> Bool {
            let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/git"); p.arguments = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"] + args
            p.currentDirectoryURL = src; p.environment = env; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
            guard (try? p.run()) != nil else { return false }
            p.waitUntilExit(); return p.terminationStatus == 0
        }
        if !git(["init", "-q", "-b", "main"]) || !git(["commit", "-q", "--allow-empty", "-m", "\(name) \(version ?? "(version not known)"), as downloaded by Coolimac"]) { try? FileManager.default.removeItem(at: src.appendingPathComponent(".git")) }
    }

    /// Downloads the repository's files at one branch (or at one commit) into `<trial>/src`. Nothing in them is run.
    /// Gives the version (commit) that was downloaded, read from the archive itself, or nil when it does not say.
    @discardableResult
    static func download(_ ref: RepoRef, branch: String, commit: String? = nil, into trial: URL) async throws -> String? {
        let src = trial.appendingPathComponent("src", isDirectory: true)
        try FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
        let encoded = branch.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? branch
        let at = commit.map { $0.range(of: "^[0-9a-f]{40}$", options: .regularExpression) != nil ? $0 : "refs/heads/\(encoded)" } ?? "refs/heads/\(encoded)"
        let url = URL(string: "\(githubDownloads)/\(ref.owner)/\(ref.repo)/tar.gz/\(at)")!
        let (file, response) = try await URLSession.shared.download(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw EngineError.message("GitHub would not give the download for that branch.") }
        // bsdtar refuses absolute paths and `..` unless told otherwise.
        let tar = Process()
        tar.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
        tar.arguments = ["-xzf", file.path, "-C", src.path, "--strip-components", "1"]
        try tar.run()
        tar.waitUntilExit()
        guard tar.terminationStatus == 0 else { throw EngineError.message("The download could not be unpacked.") }
        // GitHub writes the commit into the archive's first header (`comment=<commit>`).
        let head = Process(); let out = Pipe()
        head.executableURL = URL(fileURLWithPath: "/bin/sh")
        head.arguments = ["-c", "gunzip -c \"$0\" 2>/dev/null | head -c 4096", file.path]
        head.standardOutput = out; head.standardError = FileHandle.nullDevice
        guard (try? head.run()) != nil else { return nil }
        let text = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        head.waitUntilExit()
        let version = text.range(of: "comment=[0-9a-f]{40}", options: .regularExpression).map { String(text[$0].dropFirst(8)) }
        gitHistory(src, "\(ref.owner)/\(ref.repo)", version)
        return version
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
    /// Where pnpm 12 keeps the locks on its package store, whatever it is told (as src/native.ts: PNPM_LOCKS).
    static var pnpmLocks: String { "/private/tmp/pnpm-store-operation-locks-\(getuid())" }
    static func sealProfile(trial: URL, proxyPort: Int, readable: [String], writable: [String] = [], localPorts: [Int] = []) -> String {
        let quoted: (String) -> String = { "\"" + $0.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\"" }
        // A program walks down from the top of the disk to find itself, so it must be able to see that each folder
        // on the way exists (their names only, never what is in them).
        var ancestors: [String] = []
        for start in [trial.path] + readable + writable {
            var p = URL(fileURLWithPath: start).deletingLastPathComponent()
            while p.path != "/" && !p.path.isEmpty { if !ancestors.contains(p.path) { ancestors.append(p.path) }; p = p.deletingLastPathComponent() }
        }
        return ([
            "(version 1)",
            "(deny default)",
            "(allow file-read* file-read-metadata file-write* file-ioctl)",
            "(allow process-exec process-fork process-info-pidinfo process-info-setcontrol)",
            "(allow signal)",
            "(allow sysctl-read)",
            "(allow network* system-socket)",
            "(allow ipc-posix-shm* ipc-posix-sem*)",
            "(allow pseudo-tty)",
            "(allow mach-lookup)",
            "(allow user-preference-read)",
            "(deny file-read* (subpath \"/Users\") (subpath \"/Volumes\") (subpath \"/private/tmp\") (subpath \"/private/var/folders\") (subpath \"/private/var/tmp\") (subpath \"/Library/Keychains\") (subpath \"/private/var/db/dslocal\"))",
            "(allow file-read-metadata \(ancestors.map { "(literal \(quoted($0)))" }.joined(separator: " ")))",
            "(allow file-read* (subpath \(quoted(trial.path)))\((readable + writable).map { " (subpath \(quoted($0)))" }.joined()) (subpath \(quoted(pnpmLocks))))",
            "(deny file-write* (subpath \"/\"))",
            "(allow file-write* (subpath \(quoted(trial.path)))\(writable.map { " (subpath \(quoted($0)))" }.joined()) (subpath \(quoted(pnpmLocks))) (literal \"/dev/null\") (literal \"/dev/stdout\") (literal \"/dev/stderr\") (literal \"/dev/tty\") (literal \"/dev/dtracehelper\"))",
            "(deny file-write* (literal \(quoted(trial.path + "/output.log"))) (literal \(quoted(trial.path + "/seal.sb"))) (literal \(quoted(trial.path + "/src"))) (literal \(quoted(trial.path + "/hooks"))) (subpath \(quoted(trial.path + "/hooks"))))",
            "(deny mach-lookup)",
            "(allow mach-lookup (global-name \"com.apple.system.opendirectoryd.libinfo\") (global-name \"com.apple.system.notification_center\") (global-name \"com.apple.logd\") (global-name \"com.apple.system.logger\") (global-name \"com.apple.diagnosticd\") (global-name \"com.apple.trustd\") (global-name \"com.apple.trustd.agent\"))",
            "(deny appleevent-send)",
            "(deny signal (target others))",
            "(deny process-info* (target others))",
            "(deny network-outbound)",
            "(allow network-outbound (remote ip \"localhost:\(proxyPort)\"))",
            // A program may connect to a socket file it made in its own folders (Next.js's Turbopack talks to its own helper that way).
            "(allow network-outbound (remote unix-socket (subpath \(quoted(trial.path))))\(writable.map { " (remote unix-socket (subpath \(quoted($0))))" }.joined()))",
        ]
        // A database of its own in Docker: the one port it listens on, on this Mac.
        + localPorts.map { "(allow network-outbound (remote ip \"localhost:\($0)\"))" }
        + [""]).joined(separator: "\n")
    }

    /// A short temporary folder of a trial's own, /private/tmp/coolimac-<10 hex>. A program puts its local sockets in
    /// its temporary folder, and macOS allows a socket path of about 104 characters; the trial's own tmp was too deep.
    /// Only that trial may write to it, and it is removed with the trial. (The same as the web app's `shortTmp`.)
    static func shortTmp(_ real: URL) -> URL {
        let hex = SHA256.hash(data: Data(real.path.utf8)).map { String(format: "%02x", $0) }.joined()
        return URL(fileURLWithPath: "/private/tmp/coolimac-\(hex.prefix(10))", isDirectory: true)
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
            "HOME": inside("home"), "TMPDIR": shortTmp(trial).path, "XDG_CACHE_HOME": inside("cache"), "XDG_CONFIG_HOME": inside("home/.config"), "XDG_DATA_HOME": inside("home/.local/share"),
            "PORT": String(port), "HOST": "127.0.0.1", "CI": "true", "TERM": "xterm-256color", "LANG": "en_US.UTF-8",
            "npm_config_cache": inside("cache/npm"), "npm_config_update_notifier": "false", "COREPACK_HOME": inside("cache/corepack"),
            "BUN_INSTALL_CACHE_DIR": inside("cache/bun"), "DENO_DIR": inside("cache/deno"), "NEXT_TELEMETRY_DISABLED": "1", "ASTRO_TELEMETRY_DISABLED": "1", "HOMEBREW_NO_ANALYTICS": "1",
            "PIP_CACHE_DIR": inside("cache/pip"), "PIP_DISABLE_PIP_VERSION_CHECK": "1", "UV_CACHE_DIR": inside("cache/uv"), "PYTHONUNBUFFERED": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "GOPATH": inside("cache/go"), "GOCACHE": inside("cache/go-build"), "GOMODCACHE": inside("cache/go/pkg/mod"), "GOFLAGS": "-mod=mod", "GOTOOLCHAIN": "local",
            "CARGO_HOME": inside("cache/cargo"), "CARGO_TERM_COLOR": "never",
            // Package managers and most programs reach the internet through the app's proxy with these.
            "HTTP_PROXY": proxyURL, "HTTPS_PROXY": proxyURL, "http_proxy": proxyURL, "https_proxy": proxyURL, "ALL_PROXY": proxyURL,
            "npm_config_proxy": proxyURL, "npm_config_https_proxy": proxyURL, "NODE_USE_ENV_PROXY": "1", "NO_PROXY": "", "no_proxy": "",
        ]
        if tools.contains("cargo") && FileManager.default.fileExists(atPath: "\(home)/.rustup") { env["RUSTUP_HOME"] = URL(fileURLWithPath: "\(home)/.rustup").realPath.path }
        // pnpm 12 reads its own name for the store setting (the same as the web app).
        if tools.contains("pnpm") { env["npm_config_store_dir"] = inside("cache/pnpm-store"); env["pnpm_config_store_dir"] = inside("cache/pnpm-store") }
        return env
    }

    /// Two small files written into a trial's folder that make Node and Python programs listen on this Mac only
    /// (127.0.0.1) when they ask for every address. They are the app's own; nothing of the repository.
    private static let nodeHook = """
    const net = require('net');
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
        try nodeHook.write(to: dir.appendingPathComponent("loopback.cjs"), atomically: true, encoding: .utf8)
        try pythonHook.write(to: dir.appendingPathComponent("sitecustomize.py"), atomically: true, encoding: .utf8)
        // As a file address, so a space in the folder's name ("Application Support") does not split the setting in two.
        return ["NODE_OPTIONS": "--require \"\(dir.appendingPathComponent("loopback.cjs").path)\"", "PYTHONPATH": dir.path]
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

    /// Tools Coolimac fetches for projects that need one this Mac does not have (Trunk), kept once for every trial.
    static var toolsStore: URL {
        let d = trialsRoot.deletingLastPathComponent().appendingPathComponent("tools", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d.realPath
    }

    /// The Pythons `uv` has fetched for projects that need one this Mac does not have, shared by every trial.
    static var pythonStore: URL {
        let d = trialsRoot.deletingLastPathComponent().appendingPathComponent("pythons", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d.realPath
    }

    /// The folders GitTube's desktop-web needs read (its own, and the packages beside it), when a command uses it.
    static func helperFolders(_ command: String) -> [String] {
        guard command.contains("$COOLIMAC_DESKTOP_WEB"), let helper = Detect.desktopWeb else { return [] }
        let own = URL(fileURLWithPath: helper).deletingLastPathComponent().deletingLastPathComponent()
        let beside = own.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("node_modules")
        // desktop-web's own tsconfig extends the bit-tube project's base settings, which it must be able to read.
        let base = own.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("tsconfig.base.json")
        return [own.realPath.path] + [beside, base].filter { FileManager.default.fileExists(atPath: $0.path) }.map { $0.realPath.path }
    }

    private static func prepare(trial: URL, tools: [String], tab: Bool = false, command: String = "") throws -> (real: URL, profile: URL, proxy: Int) {
        let real = trial.realPath
        // This trial's own door on the proxy, with its own record of what it asks for.
        let proxy = try Egress.start(for: real.path)
        for d in ["home", "tmp", "cache"] { try FileManager.default.createDirectory(at: real.appendingPathComponent(d), withIntermediateDirectories: true) }
        try FileManager.default.createDirectory(at: shortTmp(real), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let profile = real.appendingPathComponent("seal.sb")
        // uv fetches the Python a project needs once, into a folder every trial shares.
        try sealProfile(trial: real, proxyPort: proxy, readable: toolFolders(tools) + (tab ? [tabFolder.path] : []) + helperFolders(command) + [toolsStore.path] + (tools.contains("uv") ? [pythonStore.path] : []), writable: (tab ? [tabStore.path] : []) + [shortTmp(real).path], localPorts: (Databases.served(real).map { [$0.port] } ?? []) + (Bridge.running(real).map { [$0.port] } ?? [])).write(to: profile, atomically: true, encoding: .utf8)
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
        let (real, profile, proxy) = try prepare(trial: trial, tools: tools, tab: tab, command: command)
        let src = try projectFolder(real, folder)
        let port = freePort()
        let log = real.appendingPathComponent("output.log")
        if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/perl")
        // What the command needs from the stores every trial shares is fetched first, by a command of the app's
        // own, in a seal of its own that may write to the stores; the repository's command can only read them, so
        // no repository can change a tool a later one will run (found by the audit of 28 November 2026). Both
        // run one after the other in the same session, so stopping it stops whichever is running.
        if let need = Detect.storeFetch(command) {
            let fetchProfile = real.appendingPathComponent("seal-fetch.sb")
            try sealProfile(trial: real, proxyPort: proxy, readable: toolFolders(tools), writable: [toolsStore.path, pythonStore.path, shortTmp(real).path]).write(to: fetchProfile, atomically: true, encoding: .utf8)
            let home = real.appendingPathComponent("fetch-" + UUID().uuidString.lowercased(), isDirectory: true)
            try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
            let script = "if [ -n \"$3\" ]; then HOME=\"$2\" UV_PYTHON_INSTALL_DIR=\"$5\" /usr/bin/sandbox-exec -f \"$1\" /bin/sh -c \"$3\"; fi; if [ -n \"$4\" ]; then (cd \"$2\" && HOME=\"$2\" UV_PYTHON_INSTALL_DIR=\"$5\" /usr/bin/sandbox-exec -f \"$1\" /bin/sh -c \"$4\"); fi; exec /usr/bin/sandbox-exec -f \"$6\" /bin/sh -c \"$7\""
            process.arguments = ["-e", "use POSIX; POSIX::setsid(); exec @ARGV or die $!;", "/usr/bin/nice", "-n", String(Limits.niceness), "/bin/sh", "-c", script, "sh", fetchProfile.path, home.path, need.tools ?? "", need.python ?? "", pythonStore.path, profile.path, Limits.prefix() + command]
        } else {
            process.arguments = ["-e", "use POSIX; POSIX::setsid(); exec @ARGV or die $!;", "/usr/bin/nice", "-n", String(Limits.niceness), "/usr/bin/sandbox-exec", "-f", profile.path, "/bin/sh", "-c", Limits.prefix() + command]
        }
        process.currentDirectoryURL = src
        var environment = sealedEnv(trial: real, tools: tools, port: port, proxy: proxy).merging(try loopbackHooks(real)) { $1 }
        if tools.contains("uv") { environment["UV_PYTHON_INSTALL_DIR"] = pythonStore.path }
        environment["COOLIMAC_TOOLS_STORE"] = toolsStore.path
        if command.contains("$COOLIMAC_DESKTOP_WEB"), let helper = Detect.desktopWeb { environment["COOLIMAC_DESKTOP_WEB"] = helper }
        // A database of its own (compiler's SQLite pen database): a file in the trial's folder that the program
        // is told about the way compiler tells a pen, once the person has given the repository one.
        let db = real.appendingPathComponent("data/app.db")
        if FileManager.default.fileExists(atPath: db.path) { environment["DATABASE_URL"] = "file:\(db.path)"; environment["SQLITE_PATH"] = db.path }
        // Or a Postgres or MySQL of its own, in Docker beside it.
        if let served = Databases.served(real) { environment.merge(served.env) { $1 } }
        // A repository the person has let use their Claude is told where its own bridge is (Bridge, Reader.swift).
        if let bridge = Bridge.running(real) { environment.merge(Bridge.env(bridge)) { $1 } }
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
        // Disk and memory measured while it runs, installing as well as running (Limits.swift).
        Limits.guardRun(process, folder: real) { text in
            if let data = text.data(using: .utf8), let h = try? FileHandle(forWritingTo: log) { h.seekToEndOfFile(); h.write(data); try? h.close() }
            onOutput(text)
        }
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
        // Its own door on the proxy is closed with it, and its short temporary folder (only ever
        // /private/tmp/coolimac-<10 hex>, made by prepare) is removed.
        Egress.close(dir.realPath.path)
        let tmp = shortTmp(dir.realPath)
        if tmp.path.range(of: "^/private/tmp/coolimac-[0-9a-f]{10}$", options: .regularExpression) != nil { try? FileManager.default.removeItem(at: tmp) }
        Bridge.stop(dir)
        // A built Rust or Node project is gigabytes: deleting it where it stood froze the window (and, in the web
        // app, the whole app). So it is moved aside at once and deleted off to the side.
        let trash = trialsRoot.deletingLastPathComponent().appendingPathComponent("trash", isDirectory: true)
        try? FileManager.default.createDirectory(at: trash, withIntermediateDirectories: true)
        let aside = trash.appendingPathComponent("\(trialID)-\(UUID().uuidString.lowercased())", isDirectory: true)
        if (try? FileManager.default.moveItem(at: dir, to: aside)) != nil { DispatchQueue.global(qos: .utility).async { delete(aside) }; return }
        delete(dir)
    }
    /// Deletes everything a closed run of the app had moved aside and not finished deleting.
    static func emptyTrash() {
        let trash = trialsRoot.deletingLastPathComponent().appendingPathComponent("trash", isDirectory: true)
        for name in (try? FileManager.default.contentsOfDirectory(atPath: trash.path)) ?? [] { delete(trash.appendingPathComponent(name, isDirectory: true)) }
    }
    private static func delete(_ dir: URL) {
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
