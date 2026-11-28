// Works out how to run a repository directly on a Mac from its files: what kind of thing it is, how to install
// it, how to start it, and whether it shows a page or is a tool you type to. Nothing here runs anything.
// This file follows src/detect.ts in the web app rule for rule; test/plan-parity.test.ts holds them together.
import Foundation

struct RunPlan: Codable {
    var stack: String            // page | node | python | go | rust
    var kind: String             // page | server | tool
    var why: String
    var install: String?
    var start: String?
    var pageFolders: [String]
    var tools: [String]
    var hint: String?

    var json: [String: Any] {
        ["stack": stack, "kind": kind, "why": why, "install": install ?? NSNull(), "start": start ?? NSNull(), "pageFolders": pageFolders, "tools": tools, "hint": hint ?? NSNull()]
    }
}

enum Detection {
    case plan(RunPlan)
    case cannot(String)
}

enum Detect {
    private static let pageOutput = ["dist", "build", "out", "_site", "public"]
    private static let compose = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"]

    private static func read(_ dir: URL, _ f: String) -> String? { try? String(contentsOf: dir.appendingPathComponent(f), encoding: .utf8) }
    private static func has(_ dir: URL, _ f: String) -> Bool { FileManager.default.fileExists(atPath: dir.appendingPathComponent(f).path) }
    private static func isFile(_ dir: URL, _ f: String) -> Bool {
        var d: ObjCBool = false
        return FileManager.default.fileExists(atPath: dir.appendingPathComponent(f).path, isDirectory: &d) && !d.boolValue
    }
    private static func firstOf(_ dir: URL, _ names: [String]) -> String? { names.first { isFile(dir, $0) } }
    private static func matches(_ pattern: String, _ text: String, _ options: NSRegularExpression.Options = []) -> Bool {
        guard let re = try? NSRegularExpression(pattern: pattern, options: options) else { return false }
        return re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }
    private static func capture(_ pattern: String, _ text: String, _ options: NSRegularExpression.Options = []) -> String? {
        guard let re = try? NSRegularExpression(pattern: pattern, options: options), let m = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)), m.numberOfRanges > 1, let r = Range(m.range(at: 1), in: text) else { return nil }
        return String(text[r])
    }

    // MARK: Node

    /// npm's install, tried again the way npm did before it was strict about versions when the first try cannot agree.
    static let npmInstall = "npm install --include=dev --no-audit --no-fund || npm install --include=dev --no-audit --no-fund --legacy-peer-deps"

    /// What is started for a project that runs in the browser tab: the app's own small server, sealed.
    static let tabStart = "node \"$COOLIMAC_TAB_SERVER\" --store \"$COOLIMAC_TAB_STORE\""
    // Packages that mean a project needs more than the browser tab can do (the same list as src/detect.ts).
    private static let tabBlock = "^(next|nuxt|astro|@sveltejs/kit|@remix-run/.*|@react-router/dev|express|fastify|koa|hono|electron.*|@electron.*|@tauri-apps/.*|tailwindcss|@tailwindcss/.*|postcss|autoprefixer|solid-js|@angular/.*|vite-plugin-.*|@[^/]+/vite-plugin-.*|unplugin.*|vitepress|@builder\\.io/qwik.*|@vitejs/plugin-legacy)$"
    /// Whether a Node project is a small Vite front-end the browser tab can run as it is.
    private static func fitsTab(_ dir: URL, _ pkg: [String: Any], _ deps: [String: Any]) -> Bool {
        if deps["vite"] == nil || pkg["workspaces"] != nil { return false }
        if deps.keys.contains(where: { $0 != "@sveltejs/vite-plugin-svelte" && matches(tabBlock, $0) }) { return false }
        let config = ["vite.config.ts", "vite.config.js", "vite.config.mjs", "vite.config.mts"].compactMap { read(dir, $0) }.first ?? ""
        var root = "."
        if let re = try? NSRegularExpression(pattern: "\\broot\\s*:\\s*['\"`]([^'\"`]+)['\"`]"), let m = re.firstMatch(in: config, range: NSRange(config.startIndex..., in: config)), let r = Range(m.range(at: 1), in: config) { root = String(config[r]) }
        if root.hasPrefix("/") || root.contains("..") { return false }
        return isFile(dir.appendingPathComponent(root), "index.html")
    }

    private static let electronTools = ["electron", "electron-vite", "electron-forge", "@electron-forge/cli", "electron-builder"]
    /// The package of a Node repository that Electron runs (GitTube's rule): the folder a script hands to
    /// `electron`, else the top when it has a main script and Electron, else a workspace package that has both, the
    /// one with a product name first. (The same as the web app's `electronAppDir`.)
    static func electronAppDir(_ dir: URL, _ pkg: [String: Any]) -> String? {
        let readP: (String) -> [String: Any]? = { rel in (try? JSONSerialization.jsonObject(with: Data((read(rel == "." ? dir : dir.appendingPathComponent(rel), "package.json") ?? "null").utf8))) as? [String: Any] }
        let usesElectron: ([String: Any]) -> Bool = { p in
            var d = p["dependencies"] as? [String: Any] ?? [:]
            for (k, v) in p["devDependencies"] as? [String: Any] ?? [:] { d[k] = v }
            return electronTools.contains { d[$0] != nil }
        }
        for body in (pkg["scripts"] as? [String: Any] ?? [:]).values.compactMap({ $0 as? String }).sorted() {
            guard var target = capture("(?:^|[\\s&|;(])electron\\s+(?!-)([^\\s&|;)]+)", body) else { continue }
            if target.hasPrefix("./") { target.removeFirst(2) }
            if target.hasSuffix("/") { target.removeLast() }
            if target.isEmpty { target = "." }
            if readP(target)?["main"] != nil { return target }
        }
        if pkg["main"] != nil && usesElectron(pkg) { return "." }
        let ws = pkg["workspaces"]
        let globs = (ws as? [String]) ?? ((ws as? [String: Any])?["packages"] as? [String]) ?? []
        var found: [(rel: String, named: Bool)] = []
        for g in globs {
            guard let parent = capture("^([^*]+)/\\*$", g) else { continue }
            let names = ((try? FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent(parent).path)) ?? []).sorted()
            for name in names {
                let rel = "\(parent)/\(name)"
                guard let app = readP(rel), app["main"] != nil else { continue }
                let viteConfig = ((try? FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent(rel).path)) ?? []).contains { matches("^electron\\.vite\\.config\\.", $0) }
                if usesElectron(app) || viteConfig { found.append((rel, app["productName"] != nil)) }
            }
        }
        return found.enumerated().sorted { ($0.element.named ? 0 : 1, $0.offset) < ($1.element.named ? 0 : 1, $1.offset) }.first?.element.rel
    }

    private static func detectNode(_ dir: URL, _ installed: (String) -> Bool, _ tab: Bool) -> Detection? {
        guard let raw = read(dir, "package.json") else { return nil }
        let pkg = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] ?? [:]
        let scripts = pkg["scripts"] as? [String: String] ?? [:]
        var deps = pkg["dependencies"] as? [String: Any] ?? [:]
        for (k, v) in pkg["devDependencies"] as? [String: Any] ?? [:] { deps[k] = v }

        // The package manager the repository itself uses, when this Mac has it; npm otherwise.
        var pm = "npm"
        if has(dir, "pnpm-lock.yaml") && installed("pnpm") { pm = "pnpm" }
        else if (has(dir, "bun.lockb") || has(dir, "bun.lock")) && installed("bun") { pm = "bun" }
        else if has(dir, "yarn.lock") && installed("yarn") { pm = "yarn" }
        // A repository whose scripts expect yarn or pnpm, on a Mac that has neither: the tool is fetched with npm
        // into the trial's own folder and used from there (excalidraw's scripts call yarn by name).
        var borrowed = false
        // The tool is the one its lock file names, else the one its package.json names ("packageManager"), else
        // pnpm for a workspace written in the `workspace:` way, which npm cannot install (dsh-browser, opencode).
        if pm == "npm" {
            let named = capture("\"packageManager\"\\s*:\\s*\"(pnpm|yarn|bun)@", raw)
            let want = has(dir, "pnpm-lock.yaml") ? "pnpm" : has(dir, "yarn.lock") ? "yarn" : (has(dir, "bun.lockb") || has(dir, "bun.lock")) ? "bun" : named ?? (raw.contains("\"workspace:") ? "pnpm" : nil)
            if let want { pm = want; borrowed = !installed(want) }
        }
        let pre = borrowed ? "export PATH=\"$HOME/.tools/bin:$PATH\" && " : ""
        let fetched = borrowed ? "npm install -g --prefix \"$HOME/.tools\" --no-audit --no-fund \(pm) && " : ""
        // A repository that ships its own node_modules (often committed from Windows) has launchers that are not
        // runnable on a Mac; `npm rebuild` makes them again after installing.
        let shipped = has(dir, "node_modules") ? " && npm rebuild --no-audit --no-fund" : ""
        // pnpm stops with an error when packages have build scripts nobody approved; here everything runs inside
        // the seal, so they are allowed.
        // A project that lists which packages may run build scripts keeps its own list; forcing them all clashes
        // with it (cc-switch). One that lists none has them all allowed, since everything runs inside the seal.
        let ownBuilds = matches("onlyBuiltDependencies|neverBuiltDependencies|ignoredBuiltDependencies|allowBuilds", "\(raw)\n\(read(dir, "pnpm-workspace.yaml") ?? "")\n\(read(dir, ".npmrc") ?? "")")
        // An old project whose packages no longer agree on versions is installed the way npm did before it was strict.
        let install = fetched + pre + (pm == "npm" ? "(\(npmInstall))\(shipped)" : pm == "pnpm" ? "pnpm install \(ownBuilds ? "" : "--config.dangerously-allow-all-builds=true ")--config.strict-dep-builds=false" : "\(pm) install")
        // pnpm checks the packages again each time a script is run, and fails where a build script was left out;
        // the install has just been done, so that check is switched off.
        let run: (String) -> String = { "\(pre)\(pm == "pnpm" ? "pnpm --config.verify-deps-before-run=false" : pm) run \($0)" }
        // npm hands a script only the arguments after `--`; the others pass them straight on.
        let runWith: (String, String) -> String = { "\(run($0)) \(pm == "npm" ? "-- " : "")\($1)" }
        // A Node project with a part written in Rust builds that part with cargo, which the seal must let it find.
        let rustPart = installed("cargo") && !sources(dir, depth: 5, { $0 == "Cargo.toml" }).isEmpty
        let tools = (pm == "npm" || borrowed ? ["node"] : ["node", pm]) + (rustPart ? ["cargo"] : [])
        if tab && fitsTab(dir, pkg, deps) {
            return .plan(RunPlan(stack: "node", kind: "tab", why: "A small front-end project (Vite). It runs in the browser tab: its files are prepared as the browser asks for them, nothing is installed into it, and the packages it uses come from one store shared by every repository.", install: nil, start: tabStart, pageFolders: [], tools: ["node"], hint: nil))
        }
        let body: (String) -> String = { scripts[$0] ?? "" }
        // A project whose way of starting launches Tauri is a desktop app with a window of its own (cc-switch).
        if let first = ["start", "dev", "serve", "preview"].first(where: { scripts[$0] != nil }), matches("(^|[\\s&|;/])tauri(\\s|$)", body(first)) {
            return .cannot("It is a desktop app that opens its own window (Tauri), not a page or a tool you type to. It needs to be installed on your own machine.")
        }
        // An Electron desktop app is run the way GitTube runs it: its own main code under GitTube's desktop-web,
        // which stands in for Electron, and its windows as a page. It is built first. (The same as the web app's.)
        if desktopWeb != nil, let electron = electronAppDir(dir, pkg), matches("^[\\w./-]+$", electron) {
            let build = scripts["build:all"] != nil ? "build:all" : scripts["build"] != nil ? "build" : nil
            let own = electron != "." ? (((try? JSONSerialization.jsonObject(with: Data((read(dir.appendingPathComponent(electron), "package.json") ?? "{}").utf8))) as? [String: Any])?["scripts"] as? [String: Any])?["build"] : nil
            let built = build.map { " && \(run($0))" } ?? (own != nil ? " && (cd \(electron) && \(run("build")))" : "")
            return .plan(RunPlan(stack: "node", kind: "server", why: "A desktop app built on Electron. Its windows are shown as a page: its own main code runs under GitTube's desktop-web, which stands in for Electron.", install: "\(install)\(built)", start: "node \"$COOLIMAC_DESKTOP_WEB\" --app \(electron)", pageFolders: [], tools: tools, hint: nil))
        }
        let word: (String, String) -> Bool = { name, s in matches("(^|[\\s&|;/])\(name)(\\s|$)", body(s)) }
        let flags: (String) -> String? = { s in
            // Only a script that itself runs Vite takes Vite's options: a project can list Vite and still start
            // with a server of its own (uptime-kuma), which would refuse them.
            if word("vite", s) && !matches("\\bvite\\s+build\\b", body(s)) && deps["next"] == nil { return "--host $HOST --port $PORT" }
            if word("next", s) { return "-H $HOST -p $PORT" }
            if word("astro", s) { return "--host $HOST --port $PORT" }
            if word("(nuxt|nuxi)", s) { return "--host $HOST --port $PORT" }
            if matches("\\bng\\s+serve\\b", body(s)) { return "--host $HOST --port $PORT" }
            if matches("(^|[\\s&|;/])webpack-dev-server(\\s|$)|\\bwebpack\\s+serve\\b", body(s)) { return "--host $HOST --port $PORT" }
            return nil  // most servers read $PORT themselves
        }
        func plan(_ kind: String, _ why: String, install: String?, start: String?, pageFolders: [String] = [], hint: String? = nil) -> Detection {
            .plan(RunPlan(stack: "node", kind: kind, why: why, install: install, start: start, pageFolders: pageFolders, tools: tools, hint: hint))
        }
        func server(_ s: String, _ why: String, build: Bool) -> Detection {
            let withBuild = build && scripts["build"] != nil ? "\(install) && \(run("build"))" : install
            return plan("server", why, install: withBuild, start: flags(s).map { runWith(s, $0) } ?? run(s))
        }

        if scripts["start"] != nil {
            let builds = matches("\\bbuild\\b", "\(scripts["prestart"] ?? "") \(scripts["postinstall"] ?? "") \(scripts["prepare"] ?? "")")
            return server("start", "A Node project. It is started with its own \"start\" script, using \(pm).", build: !builds)
        }
        if scripts["dev"] != nil { return server("dev", "A Node project with no \"start\" script. It is started with its \"dev\" script, using \(pm).", build: false) }
        if scripts["serve"] != nil { return server("serve", "A Node project. It is started with its \"serve\" script, using \(pm).", build: false) }
        if scripts["preview"] != nil && scripts["build"] != nil { return server("preview", "A Node project. It is built, then started with its \"preview\" script, using \(pm).", build: true) }
        if scripts["build"] != nil {
            return plan("page", "A Node project that builds a web page. It is built with \(pm), and the page it builds is shown.", install: "\(install) && \(run("build"))", start: nil, pageFolders: pageOutput)
        }
        if let bin = pkg["bin"] {
            let name: String, file: String
            if let one = bin as? String { name = ((pkg["name"] as? String) ?? "tool").split(separator: "/").last.map(String.init) ?? "tool"; file = one }
            else if let many = bin as? [String: String], let firstKey = orderedKeys(of: "bin", in: raw).first { name = firstKey; file = many[firstKey] ?? "" }
            else { name = "tool"; file = "" }
            return plan("tool", "A Node command-line tool. It is installed, and you type to it in its terminal.", install: install, start: nil, hint: "node \(file) --help   (the tool is \"\(name)\")")
        }
        let main = pkg["main"] as? String
        if let entry = (main.flatMap { isFile(dir, $0) ? $0 : nil }) ?? firstOf(dir, ["server.js", "index.js", "app.js", "main.js"]) {
            return plan("server", "A Node project with no scripts. It is started by running \(entry).", install: install, start: "node \(entry)")
        }
        if isFile(dir, "index.html") { return nil }  // a page that only happens to carry a package.json
        return plan("tool", "A Node project with nothing to start. It is installed, and you can look around in its terminal.", install: install, start: nil, hint: "ls")
    }

    /// The keys of one object inside a JSON text, in the order they are written (a dictionary forgets the order).
    private static func orderedKeys(of field: String, in json: String) -> [String] {
        guard let block = capture("\"\(field)\"\\s*:\\s*\\{([^}]*)\\}", json, [.dotMatchesLineSeparators]), let re = try? NSRegularExpression(pattern: "\"([^\"]+)\"\\s*:") else { return [] }
        return re.matches(in: block, range: NSRange(block.startIndex..., in: block)).compactMap { Range($0.range(at: 1), in: block).map { String(block[$0]) } }
    }

    // MARK: Python

    /// The Python a project should run on: the one it names, else 3.12, which older pinned packages still support
    /// (the newest Python often breaks them). Used when `uv` is on this Mac, which fetches that Python once.
    private static func pythonFor(_ dir: URL) -> String {
        func group(_ pattern: String, _ text: String?, _ n: Int = 1) -> String? {
            guard let text, let re = try? NSRegularExpression(pattern: pattern), let m = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)), let r = Range(m.range(at: n), in: text) else { return nil }
            return String(text[r])
        }
        if let said = group("^\\s*(\\d+\\.\\d+)", read(dir, ".python-version")) ?? group("python-(\\d+\\.\\d+)", read(dir, "runtime.txt")) { return said }
        let pattern = "requires-python\\s*=\\s*[\"'][^\"']*<(=?)\\s*3\\.(\\d+)"
        if let minor = group(pattern, read(dir, "pyproject.toml"), 2).flatMap({ Int($0) }) {
            let inclusive = !(group(pattern, read(dir, "pyproject.toml"), 1) ?? "").isEmpty
            return "3.\(minor - (inclusive ? 0 : 1))"
        }
        return "3.12"
    }

    private static func detectPython(_ dir: URL, _ installed: (String) -> Bool) -> Detection? {
        let pyproject = read(dir, "pyproject.toml")
        let requirements = read(dir, "requirements.txt")
        let scriptFile = firstOf(dir, ["manage.py", "app.py", "main.py", "server.py", "run.py"])
        if pyproject == nil && requirements == nil && !isFile(dir, "setup.py") && scriptFile == nil { return nil }
        let uv = installed("uv")
        let tools = uv ? ["python3", "uv"] : ["python3"]
        let venv = uv ? "uv venv -q --python \(pythonFor(dir)) .venv" : "python3 -m venv .venv"
        let pip = uv ? "uv pip install -q --python .venv/bin/python" : ".venv/bin/python -m pip install -q"
        var steps = [venv]
        if requirements != nil { steps.append("\(pip) -r requirements.txt") }
        if pyproject != nil || isFile(dir, "setup.py") { steps.append("\(pip) -e . || \(pip) .") }
        let install = steps.joined(separator: " && ")
        let py = ".venv/bin/python"
        let wants = "\(pyproject ?? "")\n\(requirements ?? "")".lowercased()
        func plan(_ kind: String, _ why: String, start: String?, hint: String? = nil) -> Detection {
            .plan(RunPlan(stack: "python", kind: kind, why: why, install: install, start: start, pageFolders: [], tools: tools, hint: hint))
        }
        let module: (String) -> String = { $0.hasSuffix(".py") ? String($0.dropLast(3)) : $0 }
        let source: (String) -> String = { read(dir, $0) ?? "" }
        let candidates = ["main.py", "app.py", "server.py", "api.py", "run.py", "wsgi.py", "asgi.py"].filter { isFile(dir, $0) }

        if isFile(dir, "manage.py") { return plan("server", "A Django project. It is started with its manage.py.", start: "\(py) manage.py runserver $HOST:$PORT") }
        if matches("\\bstreamlit\\b", wants), let f = firstOf(dir, ["streamlit_app.py", "app.py", "main.py"]) {
            return plan("server", "A Streamlit app.", start: ".venv/bin/streamlit run \(f) --server.address $HOST --server.port $PORT --server.headless true")
        }
        if matches("\\bgradio\\b", wants), let f = firstOf(dir, ["app.py", "main.py", "demo.py"]) {
            return plan("server", "A Gradio app.", start: "GRADIO_SERVER_NAME=$HOST GRADIO_SERVER_PORT=$PORT \(py) \(f)")
        }
        let asgiPattern = "\\b(\\w+)\\s*=\\s*(?:FastAPI|Starlette|Litestar|Quart)\\s*\\("
        if let asgi = candidates.first(where: { matches(asgiPattern, source($0)) }), let name = capture(asgiPattern, source(asgi)) {
            return plan("server", "A Python web app (\(asgi)). It is started with uvicorn.", start: "\(py) -m uvicorn \(module(asgi)):\(name) --host $HOST --port $PORT")
        }
        if let flask = candidates.first(where: { matches("\\b(\\w+)\\s*=\\s*Flask\\s*\\(", source($0)) }) {
            return plan("server", "A Flask app (\(flask)).", start: "\(py) -m flask --app \(module(flask)) run --host $HOST --port $PORT")
        }
        if let console = capture("\\[project\\.scripts\\]\\s*\\n\\s*([A-Za-z0-9_.-]+)\\s*=", pyproject ?? "") {
            return plan("tool", "A Python command-line tool. It is installed, and you type to it in its terminal.", start: nil, hint: ".venv/bin/\(console) --help")
        }
        if let serves = candidates.first(where: { matches("\\b(http\\.server|HTTPServer|socketserver|aiohttp|tornado|bottle|\\.run\\s*\\(\\s*host|uvicorn\\.run|serve_forever)\\b", source($0)) }) {
            return plan("server", "A Python program that serves a page (\(serves)).", start: "\(py) \(serves)")
        }
        if let script = candidates.first ?? scriptFile {
            return plan("tool", "A Python program (\(script)). It is installed, and you run it in its terminal.", start: nil, hint: ".venv/bin/python \(script)")
        }
        return plan("tool", "A Python package. It is installed, and you can use it in its terminal.", start: nil, hint: ".venv/bin/python")
    }

    // MARK: Go and Rust

    /// Source files named by `match`, down to `depth` folders, outside dependencies and build output.
    private static func sources(_ dir: URL, depth: Int, limit: Int = 400, _ match: (String) -> Bool) -> [URL] {
        let skip: Set<String> = ["node_modules", "vendor", "target", "dist", "build", "testdata", ".git"]
        var found: [URL] = []
        func walk(_ d: URL, _ left: Int) {
            guard let entries = try? FileManager.default.contentsOfDirectory(at: d, includingPropertiesForKeys: [.isDirectoryKey]) else { return }
            for e in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                if found.count >= limit { return }
                let isDir = (try? e.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
                let name = e.lastPathComponent
                if !isDir && match(name) { found.append(e) }
                else if isDir && left > 0 && !skip.contains(name) && !name.hasPrefix(".") { walk(e, left - 1) }
            }
        }
        walk(dir, depth)
        return found
    }
    private static func anySource(_ files: [URL], _ pattern: String, _ options: NSRegularExpression.Options = []) -> Bool {
        files.contains { (try? String(contentsOf: $0, encoding: .utf8)).map { matches(pattern, $0, options) } ?? false }
    }

    private static func detectGo(_ dir: URL, _ installed: (String) -> Bool = { _ in false }) -> Detection? {
        guard isFile(dir, "go.mod") else { return nil }
        let isGo: (String) -> Bool = { $0.hasSuffix(".go") && !$0.hasSuffix("_test.go") }
        // The program is at the top, or under cmd/<name> (the usual place when the top is a library).
        var pkg = "."
        if !anySource(sources(dir, depth: 0, isGo), "^\\s*package\\s+main\\b", [.anchorsMatchLines]) {
            let cmd = dir.appendingPathComponent("cmd")
            let cmds = ((try? FileManager.default.contentsOfDirectory(at: cmd, includingPropertiesForKeys: [.isDirectoryKey])) ?? [])
                .filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false }.map { $0.lastPathComponent }.sorted()
            guard let first = cmds.first else {
                return .plan(RunPlan(stack: "go", kind: "tool", why: "A Go library with no program of its own. Its code is fetched, and you can look around in its terminal.", install: "go mod download", start: nil, pageFolders: [], tools: ["go"], hint: "go test ./..."))
            }
            // With several programs, the one named after the module itself is the main one (podinfo, beside its podcli).
            var named: String?
            if let mod = read(dir, "go.mod"), let re = try? NSRegularExpression(pattern: "^module\\s+\\S*?([^/\\s]+)\\s*$", options: [.anchorsMatchLines]), let m = re.firstMatch(in: mod, range: NSRange(mod.startIndex..., in: mod)), let r = Range(m.range(at: 1), in: mod) { named = String(mod[r]) }
            pkg = "./cmd/\(named.flatMap { cmds.contains($0) ? $0 : nil } ?? first)"
        }
        // Web files a Go program embeds (`//go:embed dist`) that are not in the repository have to be built first, by
        // the front-end project they belong to (frp, new-api).
        var builds: [String] = []
        var webTools: [String] = []
        if let embed = try? NSRegularExpression(pattern: "^//go:embed\\s+(.+)$", options: [.anchorsMatchLines]) {
            for f in sources(dir, depth: 4, isGo) {
                guard let text = try? String(contentsOf: f, encoding: .utf8) else { continue }
                for m in embed.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                    guard let r = Range(m.range(at: 1), in: text) else { continue }
                    for token in text[r].trimmingCharacters(in: .whitespaces).split(whereSeparator: { $0 == " " || $0 == "\t" }) {
                        var wanted = String(token)
                        if wanted.hasPrefix("all:") { wanted.removeFirst(4) }
                        wanted = wanted.replacingOccurrences(of: "\"", with: "").replacingOccurrences(of: "`", with: "")
                        if let cut = wanted.firstIndex(where: { "*?[".contains($0) }) { wanted = String(wanted[..<cut]) }
                        while wanted.hasSuffix("/") { wanted.removeLast() }
                        if wanted.isEmpty || wanted.contains("..") { continue }
                        let target = f.deletingLastPathComponent().realPath.appendingPathComponent(wanted)
                        if FileManager.default.fileExists(atPath: target.path) { continue }
                        // Both are compared by their real paths (a folder under /var is really under /private/var).
                        let top = dir.realPath.path
                        var d = target.deletingLastPathComponent()
                        while d.path.hasPrefix(top) {
                            if isFile(d, "package.json"), matches("\"build\"\\s*:", read(d, "package.json") ?? "") {
                                let rel = d.path == top ? "." : String(d.path.dropFirst(top.count + 1))
                                // The front-end part is set up with the package tool its own lock file names, when this Mac has it.
                                let tool = (isFile(d, "bun.lock") || isFile(d, "bun.lockb")) && installed("bun") ? "bun" : isFile(d, "pnpm-lock.yaml") && installed("pnpm") ? "pnpm" : isFile(d, "yarn.lock") && installed("yarn") ? "yarn" : "npm"
                                if tool != "npm" && !webTools.contains(tool) { webTools.append(tool) }
                                // A front-end made from the usual Vue starter runs a type-check before building; when that check
                                // fails with newer tools, its plain build (`build-only`) is used.
                                let plain = matches("\"build-only\"\\s*:", read(d, "package.json") ?? "") ? " || \(tool) run build-only" : ""
                                let step = tool == "npm" ? "(cd \(rel) && (\(npmInstall)) && (npm run build\(plain)))" : "(cd \(rel) && \(tool) install && (\(tool) run build\(plain)))"
                                if matches("^[\\w./-]+$", rel) && !builds.contains(step) { builds.append(step) }
                                break
                            }
                            if d.path == top { break }
                            d = d.deletingLastPathComponent()
                        }
                    }
                }
            }
        }
        let install = (builds + ["go build -o .coolimac-app \(pkg)"]).joined(separator: " && ")
        let goTools = builds.isEmpty ? ["go"] : ["go", "node"] + webTools
        let web = anySource(sources(dir, depth: 4, isGo), "\\b(ListenAndServe(TLS)?|http\\.Serve(TLS)?)\\s*\\(|gin\\.(Default|New)\\s*\\(|echo\\.New\\s*\\(|fiber\\.New\\s*\\(|chi\\.NewRouter\\s*\\(|mux\\.NewRouter\\s*\\(")
        if web { return .plan(RunPlan(stack: "go", kind: "server", why: "A Go program that serves a page. It is built, then started.", install: install, start: "./.coolimac-app", pageFolders: [], tools: goTools, hint: nil)) }
        return .plan(RunPlan(stack: "go", kind: "tool", why: "A Go command-line tool. It is built, and you type to it in its terminal.", install: install, start: nil, pageFolders: [], tools: goTools, hint: "./.coolimac-app --help"))
    }

    /// The older Node an old project needs, or nil. This Mac's Node is far newer than what a project from some
    /// years ago was written for, and such a project stops inside its own old packages. A project is taken as old
    /// when it uses webpack 4 or older, its old dev server, Babel 6 or node-sass, or when it names a Node of 18 or
    /// older itself. Node 16 is the oldest made for Apple silicon. (The same rule as the web app's `olderNode`.)
    static func olderNode(_ dir: URL) -> Int? {
        guard let pkg = (try? JSONSerialization.jsonObject(with: Data((read(dir, "package.json") ?? "{}").utf8))) as? [String: Any] else { return nil }
        var deps = pkg["dependencies"] as? [String: Any] ?? [:]
        for (k, v) in pkg["devDependencies"] as? [String: Any] ?? [:] { deps[k] = v }
        let major: (String?) -> Int? = { v in capture("(\\d+)", v ?? "").flatMap { Int($0) } }
        let fit: (Int?) -> Int? = { m in m == nil || m! > 18 ? nil : max(16, m!) }
        if let named = capture("^\\s*v?(\\d+)", read(dir, ".nvmrc") ?? read(dir, ".node-version") ?? "") { return fit(Int(named)) }
        let engine = (((pkg["engines"] as? [String: Any])?["node"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if let n = capture("<\\s*=?\\s*(\\d+)", engine).flatMap({ Int($0) }) { return fit(n - (matches("<\\s*=", engine) ? 0 : 1)) }
        if matches("^[~^]?\\s*\\d+(\\.(\\d+|x|\\*))*$", engine) { return fit(major(engine)) }
        let old: (String, Int) -> Bool = { name, upTo in
            guard let v = deps[name] as? String, let m = major(v) else { return false }
            return m <= upTo && !matches("^(github:|git|https?:|file:|\\*|latest)", v)
        }
        return old("webpack", 4) || old("webpack-dev-server", 3) || deps["babel-core"] != nil || deps["node-sass"] != nil ? 16 : nil
    }
    /// What a command needs fetched into the stores every trial shares (Trunk and its helpers, an older Node, a
    /// Python), as commands of the app's own that run nothing of the repository's; nil when it needs nothing.
    /// (The same as the web app's `storeFetch`.)
    static func storeFetch(_ command: String) -> (tools: String?, python: String?)? {
        var tools: [String] = []
        if command.contains(trunkGet) { tools.append("\(trunkGet) && \(bindgenGet)") }
        if let from = command.range(of: "A=arm64; "), let end = command.range(of: "export PATH=\"$N/bin:$PATH\"", range: from.lowerBound..<command.endIndex) { tools.append(String(command[from.lowerBound..<end.upperBound])) }
        let python = capture("uv venv -q --python (\\d+\\.\\d+)\\b", command).map { "uv python install --no-config \($0)" }
        return tools.isEmpty && python == nil ? nil : (tools.isEmpty ? nil : tools.joined(separator: "; "), python)
    }
    /// Fetches that Node once into the shared tools folder (from nodejs.org) and puts it in front of this Mac's.
    static func olderNodeGet(_ m: Int) -> String { "A=arm64; \(m <= 16 ? "arch -x86_64 /usr/bin/true 2>/dev/null && A=x64; " : "")N=\"$COOLIMAC_TOOLS_STORE/node-\(m)-$A\"; [ -x \"$N/bin/node\" ] || { F=$(curl -fsSL https://nodejs.org/dist/latest-v\(m).x/SHASUMS256.txt | grep -o \"node-v[0-9.]*-darwin-$A.tar.gz\" | head -1); [ -n \"$F\" ] && mkdir -p \"$N\" && curl -fsSL \"https://nodejs.org/dist/latest-v\(m).x/$F\" | tar -xz -C \"$N\" --strip-components 1; }; export PATH=\"$N/bin:$PATH\"" }
    private static func withOlderNode(_ dir: URL, _ found: Detection?) -> Detection? {
        guard case .plan(var plan)? = found, plan.stack == "node", plan.kind != "tab", let m = olderNode(dir) else { return found }
        let get = olderNodeGet(m)
        plan.why += " It is an old project, so Node \(m) is fetched for it and used instead of this Mac's."
        plan.install = plan.install.map { "\(get); { \($0); }" }
        plan.start = plan.start.map { "\(get); \($0)" }
        return .plan(plan)
    }

    /// Trunk (the tool that builds a Rust app for the browser) and its two helpers, fetched once into Coolimac's
    /// shared tools folder. Trunk cannot download its helpers itself inside the seal. (The same lines as the web app's.)
    static let trunkGet = "{ [ -x \"$COOLIMAC_TOOLS_STORE/bin/trunk\" ] || { mkdir -p \"$COOLIMAC_TOOLS_STORE/bin\" && curl -fsSL \"https://github.com/trunk-rs/trunk/releases/download/v0.22.2/trunk-$(uname -m | sed s/arm64/aarch64/)-apple-darwin.tar.gz\" | tar -xz -C \"$COOLIMAC_TOOLS_STORE/bin\"; }; }"
    static let bindgenGet = "V=$(awk '/^name = \"wasm-bindgen\"$/{getline; gsub(/[^0-9.]/,\"\"); print; exit}' Cargo.lock 2>/dev/null); A=$(uname -m | sed s/arm64/aarch64/); if [ -n \"$V\" ]; then B=\"$COOLIMAC_TOOLS_STORE/wasm-bindgen-$V\"; [ -x \"$B/wasm-bindgen\" ] || { mkdir -p \"$B\" && curl -fsSL \"https://github.com/rustwasm/wasm-bindgen/releases/download/$V/wasm-bindgen-$V-$A-apple-darwin.tar.gz\" | tar -xz -C \"$B\" --strip-components 1; }; export PATH=\"$B:$PATH\"; fi; O=\"$COOLIMAC_TOOLS_STORE/binaryen-131\"; [ -x \"$O/bin/wasm-opt\" ] || { mkdir -p \"$O\" && curl -fsSL \"https://github.com/WebAssembly/binaryen/releases/download/version_131/binaryen-version_131-$(uname -m)-macos.tar.gz\" | tar -xz -C \"$O\" --strip-components 1; }; export PATH=\"$O/bin:$PATH\""

    /// GitTube's desktop-web (the owner's bit-tube project, apps/desktop-web): it builds an eframe desktop app so that
    /// its window is served as a page. Coolimac uses it as it is when it is on this Mac. COOLIMAC_DESKTOP_WEB names
    /// another place for it; set to nothing, it is not used.
    static var desktopWeb: String? {
        let p = ProcessInfo.processInfo.environment["COOLIMAC_DESKTOP_WEB"] ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Projects/bit-tube/apps/desktop-web/src/main.ts").path
        return !p.isEmpty && FileManager.default.fileExists(atPath: p) ? p : nil
    }

    /// A project may pin one exact Rust this Mac does not have while its own Cargo.toml says an older Rust is
    /// enough: then this Mac's Rust is used for it. (The same rule and line as the web app's `RUST_PIN`.)
    static let rustPin = "P=$(find . -maxdepth 4 -name node_modules -prune -o \\( -name rust-toolchain.toml -o -name rust-toolchain \\) -print 2>/dev/null | head -1); T=$( [ -n \"$P\" ] && { sed -n 's/^ *channel *= *\"\\([^\"]*\\)\".*/\\1/p' \"$P\" 2>/dev/null; [ \"${P##*.}\" = toml ] || head -1 \"$P\"; } | head -1); D=\"${RUSTUP_HOME:-$HOME/.rustup}/toolchains/$T-$(uname -m | sed s/arm64/aarch64/)-apple-darwin\"; H=1; [ -d \"$D\" ] || H=; for G in $( [ -n \"$P\" ] && sed -n 's/^ *targets *= *\\[\\(.*\\)\\].*/\\1/p' \"$P\" 2>/dev/null | tr -d '\" ' | tr ',' ' '); do [ -d \"$D/lib/rustlib/$G\" ] || H=; done; S=$(rustc +stable --version 2>/dev/null | awk '{print $2}'); O=$(printf '%s\\n%s\\n' \"$T\" \"$S\" | sort -V | head -1); if [ -n \"$T\" ] && [ -z \"$H\" ] && [ -n \"$S\" ] && { [ \"$O\" = \"$T\" ] || [ \"${RUST_OLDER_OK:-}\" = 1 ]; }; then export RUSTUP_TOOLCHAIN=stable; echo \"[it asks for Rust $T, which this Mac does not have; this Mac's Rust $S is used: Rust builds code written for an older Rust, and a newer pin is used only where the project says an older Rust is enough]\"; fi"
    /// What the app put in front of a plan's own command (a Rust pin set aside, an older Node), so that a start
    /// command the person gives instead keeps it. (The same as the web app's `keptPrefix`.)
    static func keptPrefix(_ planned: String?) -> String {
        let c = planned ?? ""
        var rest = Substring(c)
        var out = ""
        if let r = c.range(of: rustPin) {
            out = (c[..<r.lowerBound].hasSuffix("RUST_OLDER_OK=1; ") ? "RUST_OLDER_OK=1; " : "") + rustPin + "; "
            rest = c[r.upperBound...].dropFirst(2)
        }
        if rest.hasPrefix("A=arm64; "), let end = rest.range(of: "export PATH=\"$N/bin:$PATH\"; ") { out += rest[..<end.upperBound] }
        return out
    }

    private static func withRustPin(_ dir: URL, _ found: Detection?) -> Detection? {
        guard case .plan(var plan)? = found, plan.stack == "rust" || plan.tools.contains("cargo"),
              !sources(dir, depth: 4, { $0 == "rust-toolchain.toml" || $0 == "rust-toolchain" }).isEmpty else { return found }
        let ok = matches("^\\s*rust-version\\s*=", read(dir, "Cargo.toml") ?? "", [.anchorsMatchLines]) ? "RUST_OLDER_OK=1; " : ""
        plan.install = plan.install.map { "\(ok)\(rustPin); \($0)" }
        if plan.kind != "page" { plan.start = plan.start.map { "\(ok)\(rustPin); \($0)" } }
        return .plan(plan)
    }

    private static func detectRust(_ dir: URL) -> Detection? {
        guard read(dir, "Cargo.toml") != nil else { return nil }
        let tomls = sources(dir, depth: 3) { $0 == "Cargo.toml" }
        let deps: (String) -> Bool = { name in anySource(tomls, "^\\s*(\\[(?:[^\\]]*\\.)?dependencies\\.\(name)\\]|\(name)\\s*(=|\\.workspace|\\.version))", [.anchorsMatchLines]) }
        let web = ["actix-web", "axum", "rocket", "warp", "poem", "salvo", "tide", "tiny_http", "hyper", "rouille"]
        let windows = ["eframe", "winit", "iced", "tauri", "bevy", "slint", "gtk4", "gtk", "macroquad", "ggez", "sdl2"]
        // A Rust app with a browser build made by Trunk (a folder with a Trunk.toml, or an index.html that says
        // `data-trunk`) is built to WebAssembly and shown as a page: nothing of it runs on the Mac once it is built.
        let trunkAt = sources(dir, depth: 3) { $0 == "Trunk.toml" || $0 == "index.html" }
            .filter { $0.lastPathComponent == "Trunk.toml" || matches("data-trunk", read($0.deletingLastPathComponent(), "index.html") ?? "") }
            .map { $0.deletingLastPathComponent().realPath }.filter { isFile($0, "index.html") }
            .sorted { $0.path.split(separator: "/").count < $1.path.split(separator: "/").count }.first
        if let trunkAt {
            let top = dir.realPath.path
            let rel = trunkAt.path == top ? "." : String(trunkAt.path.dropFirst(top.count + 1))
            let dist = capture("^\\s*dist\\s*=\\s*[\"']([^\"']+)[\"']", read(trunkAt, "Trunk.toml") ?? "", [.anchorsMatchLines]) ?? "dist"
            // Where the built page lands, from the project's folder (`../../dist/web` from `apps/web` is `dist/web`).
            var parts: [String] = []
            for p in "\(rel)/\(dist)".split(separator: "/").map(String.init) { if p == ".." { _ = parts.popLast() } else if p != "." { parts.append(p) } }
            if matches("^[\\w./-]+$", rel), matches("^[\\w./-]+$", dist), !dist.hasPrefix("/") {
                return .plan(RunPlan(stack: "rust", kind: "page", why: "A Rust app with a browser build (Trunk). It is built to WebAssembly once, and then runs in the browser tab; nothing of it runs on this Mac after that.", install: "\(trunkGet) && \(bindgenGet); (cd \(rel) && \"$COOLIMAC_TOOLS_STORE/bin/trunk\" build --release)", start: nil, pageFolders: [parts.joined(separator: "/")], tools: ["cargo"], hint: nil))
            }
        }
        // An eframe app is not turned away when GitTube's desktop-web is here: it is built with it and its window is
        // shown as a page (the storytold repositories, which GitTube already runs this way).
        if windows.first(where: deps) == "eframe", desktopWeb != nil {
            let uses = "^\\s*\\[(?:[^\\]]*\\.)?dependencies\\.eframe\\]|^\\s*eframe\\s*(?:=|\\.workspace\\b|\\.version\\b|\\.path\\b)"
            let top = dir.realPath.path
            let crates = tomls.map { $0.deletingLastPathComponent().realPath }.filter { folder in
                let toml = read(folder, "Cargo.toml") ?? ""
                return matches("^\\s*\\[package\\]", toml, [.anchorsMatchLines]) && matches(uses, toml, [.anchorsMatchLines]) && (matches("^\\s*\\[\\[bin\\]\\]", toml, [.anchorsMatchLines]) || isFile(folder.appendingPathComponent("src"), "main.rs"))
            }.sorted { $0.path.split(separator: "/").count < $1.path.split(separator: "/").count }
            if let crate = crates.first {
                let rel = crate.path == top ? "." : String(crate.path.dropFirst(top.count + 1))
                if matches("^[\\w./-]+$", rel) {
                    let app = "node \"$COOLIMAC_DESKTOP_WEB\" --eframe \(rel)"
                    return .plan(RunPlan(stack: "rust", kind: "server", why: "A desktop app built on eframe. Its window is shown as a page: it is built with GitTube's desktop-web, which stands in for the window.", install: "\(app) --build", start: app, pageFolders: [], tools: ["cargo", "node"], hint: nil))
                }
            }
        }
        if let window = windows.first(where: deps) {
            return .cannot("It is a desktop app that opens its own window (\(window)), not a page or a tool you type to. It needs to be installed on your own machine.")
        }
        if web.contains(where: deps) { return .plan(RunPlan(stack: "rust", kind: "server", why: "A Rust program that serves a page. It is built, then started.", install: "cargo build --release", start: "cargo run --release", pageFolders: [], tools: ["cargo"], hint: nil)) }
        return .plan(RunPlan(stack: "rust", kind: "tool", why: "A Rust command-line tool. It is built, and you type to it in its terminal.", install: "cargo build --release", start: nil, pageFolders: [], tools: ["cargo"], hint: "cargo run --release -- --help"))
    }

    // MARK: the choice

    /// Chooses how to run the project in `dir`. `installed` says whether a program is on this Mac; a plan never
    /// names a program that is not there without saying so in its reason.
    /// What a repository says about running itself in a `gittube.json` (GitTube's own file).
    private static func manifest(_ dir: URL) -> (install: String?, start: String?)? {
        for f in ["gittube.json", ".gittube.json"] {
            if let raw = read(dir, f), let m = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] { return (m["install"] as? String, m["start"] as? String) }
        }
        return nil
    }

    /// `tab` false asks for the way that runs on the Mac even when the browser tab would do.
    static func detect(_ dir: URL, installed: (String) -> Bool, tab: Bool = true) -> Detection {
        if let said = manifest(dir), let start = said.start {
            let worked = detectBy(dir, installed: installed, tab: false)
            if case .plan(let p) = worked {
                return .plan(RunPlan(stack: p.stack, kind: "server", why: "It says how to run itself, in its gittube.json.", install: said.install ?? p.install, start: start, pageFolders: [], tools: p.tools, hint: nil))
            }
            return .plan(RunPlan(stack: "node", kind: "server", why: "It says how to run itself, in its gittube.json.", install: said.install, start: start, pageFolders: [], tools: [], hint: nil))
        }
        return detectBy(dir, installed: installed, tab: tab)
    }

    private static func detectBy(_ dir: URL, installed: (String) -> Bool, tab: Bool) -> Detection {
        // A PHP or Ruby on Rails app carries a package.json for its page assets, but is not a Node project: it needs
        // its own language's packages and a database server. Coolimac runs neither, so it says so instead of
        // failing oddly (bagisto, monica, BookStack, firefly-iii; mastodon, forem, huginn).
        if isFile(dir, "artisan") || (isFile(dir, "composer.json") && isFile(dir.appendingPathComponent("public"), "index.php")) { return .cannot("It is a PHP app (Laravel or the like). It needs PHP, its PHP packages and a database server; Coolimac sets up none of those, so it cannot run it.") }
        if isFile(dir, "Gemfile") && (isFile(dir, "config.ru") || isFile(dir.appendingPathComponent("bin"), "rails") || isFile(dir.appendingPathComponent("config"), "application.rb")) { return .cannot("It is a Ruby on Rails app. It needs its Ruby packages and a database server; Coolimac sets up neither, so it cannot run it.") }
        func need(_ d: Detection?) -> Detection? {
            guard case .plan(let plan)? = d else { return d }
            guard let missing = plan.tools.first(where: { !installed($0) }) else { return d }
            let name = missing == "cargo" ? "Rust" : missing == "python3" ? "Python" : missing == "go" ? "Go" : missing == "node" ? "Node" : missing
            return .cannot("It needs \(name), which is not installed on this Mac.")
        }
        if let found = need(withRustPin(dir, withOlderNode(dir, detectNode(dir, installed, tab)))) ?? need(detectPython(dir, installed)) ?? need(detectGo(dir, installed)) ?? need(withRustPin(dir, detectRust(dir))) { return found }
        if isFile(dir, "index.html") { return .plan(RunPlan(stack: "page", kind: "page", why: "A plain web page (index.html). Its files are shown as they are.", install: nil, start: nil, pageFolders: [""], tools: [], hint: nil)) }
        if let sub = ["public", "docs", "site", "www", "dist"].first(where: { isFile(dir.appendingPathComponent($0), "index.html") }) {
            return .plan(RunPlan(stack: "page", kind: "page", why: "A plain web page, in its \(sub) folder. Its files are shown as they are.", install: nil, start: nil, pageFolders: [sub], tools: [], hint: nil))
        }
        if isFile(dir, "Dockerfile") || compose.contains(where: { isFile(dir, $0) }) { return .cannot("It only says how to run in Docker, which needs a Linux machine. This app does not use one.") }
        return .cannot("There is no web page or project file at the top of this repository, so there is no known way to run it. It may need to be installed on your own machine.")
    }
}
