// Works out how to run a repository directly on a Mac from its files: what kind of thing it is, how to install
// it, how to start it, and whether it shows a page or is a tool you type to. Nothing here runs anything.
// This file follows src/detect.ts in the web app rule for rule; test/plan-parity.test.ts holds them together.
import Foundation

struct RunPlan {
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
        let tools = pm == "npm" || borrowed ? ["node"] : ["node", pm]
        if tab && fitsTab(dir, pkg, deps) {
            return .plan(RunPlan(stack: "node", kind: "tab", why: "A small front-end project (Vite). It runs in the browser tab: its files are prepared as the browser asks for them, nothing is installed into it, and the packages it uses come from one store shared by every repository.", install: nil, start: tabStart, pageFolders: [], tools: ["node"], hint: nil))
        }
        let body: (String) -> String = { scripts[$0] ?? "" }
        // A project whose way of starting launches Tauri is a desktop app with a window of its own (cc-switch).
        if let first = ["start", "dev", "serve", "preview"].first(where: { scripts[$0] != nil }), matches("(^|[\\s&|;/])tauri(\\s|$)", body(first)) {
            return .cannot("It is a desktop app that opens its own window (Tauri), not a page or a tool you type to. It needs to be installed on your own machine.")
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

    private static func detectRust(_ dir: URL) -> Detection? {
        guard read(dir, "Cargo.toml") != nil else { return nil }
        let tomls = sources(dir, depth: 3) { $0 == "Cargo.toml" }
        let deps: (String) -> Bool = { name in anySource(tomls, "^\\s*(\\[(?:[^\\]]*\\.)?dependencies\\.\(name)\\]|\(name)\\s*(=|\\.workspace|\\.version))", [.anchorsMatchLines]) }
        let web = ["actix-web", "axum", "rocket", "warp", "poem", "salvo", "tide", "tiny_http", "hyper", "rouille"]
        let windows = ["eframe", "winit", "iced", "tauri", "bevy", "slint", "gtk4", "gtk", "macroquad", "ggez", "sdl2"]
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
        if let found = need(detectNode(dir, installed, tab)) ?? need(detectPython(dir, installed)) ?? need(detectGo(dir, installed)) ?? need(detectRust(dir)) { return found }
        if isFile(dir, "index.html") { return .plan(RunPlan(stack: "page", kind: "page", why: "A plain web page (index.html). Its files are shown as they are.", install: nil, start: nil, pageFolders: [""], tools: [], hint: nil)) }
        if let sub = ["public", "docs", "site", "www", "dist"].first(where: { isFile(dir.appendingPathComponent($0), "index.html") }) {
            return .plan(RunPlan(stack: "page", kind: "page", why: "A plain web page, in its \(sub) folder. Its files are shown as they are.", install: nil, start: nil, pageFolders: [sub], tools: [], hint: nil))
        }
        if isFile(dir, "Dockerfile") || compose.contains(where: { isFile(dir, $0) }) { return .cannot("It only says how to run in Docker, which needs a Linux machine. This app does not use one.") }
        return .cannot("There is no web page or project file at the top of this repository, so there is no known way to run it. It may need to be installed on your own machine.")
    }
}
