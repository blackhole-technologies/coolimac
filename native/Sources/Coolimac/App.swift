// The window: a box to paste a GitHub address, the list of repositories being tried, and the selected one shown
// inside the app: its page, or a box to type commands to it. It can also be started without a window, to be
// checked: `--plan <folder>` prints how a folder would be run, `--selftest <folder>` runs it through the engine,
// `--print-seal` prints the seal, `--proxy-only` runs the proxy alone.
import SwiftUI
import WebKit
import UniformTypeIdentifiers

@main
enum Main {
    static func main() {
        // A Mac app opened from the Finder may keep only 256 files open at once, and every connection a repository
        // makes through the app's proxy holds two. Found on 29 November 2026: with 80 downloads at once through the
        // proxy at that limit, 76 failed, which is the time-out the real Doodle3D-Transform hit while installing.
        // The limit is raised to what macOS allows a program (10,240) before anything else is done.
        var files = rlimit()
        if getrlimit(RLIMIT_NOFILE, &files) == 0 {
            files.rlim_cur = min(files.rlim_max, rlim_t(OPEN_MAX))
            _ = setrlimit(RLIMIT_NOFILE, &files)
        }
        let args = CommandLine.arguments
        func value(_ flag: String, _ offset: Int = 1) -> String? { args.firstIndex(of: flag).flatMap { args.count > $0 + offset ? args[$0 + offset] : nil } }
        if let folder = value("--plan") {
            let out: [String: Any]
            switch Detect.detect(URL(fileURLWithPath: folder), installed: Engine.installed) {
            case .plan(let p): out = p.json
            case .cannot(let reason): out = ["cannot": reason]
            }
            let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys, .withoutEscapingSlashes])
            print(String(data: data, encoding: .utf8)!)
            exit(0)
        }
        // Reads a folder's code the way a trial's is read before it runs (Reader.swift) and prints the card's lines.
        if let trial = value("--read"), let project = value("--read", 2) {
            let covers = value("--read", 3) ?? "own"
            Task.detached {
                let result = await Reader.read(trial: URL(fileURLWithPath: trial), project: URL(fileURLWithPath: project), covers: covers, repo: "local/check", description: nil)
                if let card = result.card { print("level: \(card.level)"); card.lines.forEach { print($0) }; exit(0) }
                print("could not read: \(result.problem ?? "no reason was given")"); exit(1)
            }
            dispatchMain()
        }
        // Takes one repository through the app's own trial flow with no window, and says how it went: its state, its
        // note and the reading of its code. With --go-on, a trial the reading stopped is then told to run anyway.
        // Refused without a data folder of the check's own, because the app clears its trials folder when it starts.
        if let address = value("--try") {
            guard ProcessInfo.processInfo.environment["COOLIMAC_DATA"] != nil else { print("--try needs COOLIMAC_DATA, a data folder of its own"); exit(2) }
            let goOn = args.contains("--go-on")
            MainActor.assumeIsolated {
                let store = TrialStore()
                // With --on-mac it is run on the Mac even where the browser tab would do, as the window's own button asks.
                store.start(address, onMac: args.contains("--on-mac"))
                Task { @MainActor in
                    @MainActor func settled() async -> Trial? {
                        let limit = Int(ProcessInfo.processInfo.environment["COOLIMAC_TRY_SECONDS"] ?? "") ?? 600
                        for _ in 0..<(limit * 4) { if let t = store.trials.first, t.state != .working, !t.repairing { return t }; try? await Task.sleep(nanoseconds: 250_000_000) }
                        return store.trials.first
                    }
                    @MainActor func say(_ t: Trial, _ head: String) {
                        print("\(head): \(t.state.rawValue)"); print("note: \(t.note)")
                        if let card = t.reading { print("reading: \(card.headline)"); card.lines.dropFirst().forEach { print("  \($0)") } }
                        if t.wantsClaude { print("wants claude: yes") }
                        if !t.wantsNames.isEmpty { print("wants names: \(t.wantsNames.joined(separator: ", "))") }
                        if !t.setupLine.isEmpty { print("setup: \(t.setupLine)") }
                        print("connection time-outs in its output: \(t.output.components(separatedBy: "ETIMEDOUT").count - 1)")
                        print("last printed: \(t.output.split(separator: "\n").suffix(2).joined(separator: " | ").prefix(300))")
                        print("why: \(t.why)"); print("install: \(t.plan?.install ?? "(none)")"); t.attempts.forEach { print("attempt \($0)") }
                        // A check can ask whether the program has printed a given line yet (COOLIMAC_TRY_LOOK).
                        if let look = ProcessInfo.processInfo.environment["COOLIMAC_TRY_LOOK"] { print("printed \"\(look)\": \(t.output.contains(look) ? "yes" : "no")") }
                    }
                    guard let first = await settled() else { print("no trial was started"); exit(1) }
                    say(first, "state")
                    // With --watch, what its door has seen is waited for and said (COOLIMAC_WATCH_SECONDS shortens the wait).
                    if args.contains("--watch"), first.state == .running {
                        for _ in 0..<160 { if let t = store.trials.first, !t.seenNote.isEmpty { break }; try? await Task.sleep(nanoseconds: 250_000_000) }
                        print("seen: \(store.trials.first?.seenNote ?? "")")
                    }
                    if goOn, first.state == .held {
                        store.type("echo typed-while-held", to: first.id); store.wake(first.id, command: "echo started-while-held")
                        try? await Task.sleep(nanoseconds: 1_500_000_000)
                        let still = store.trials.first!
                        print("typed or started while held: \(still.state == .held && !still.output.contains("while-held") ? "refused" : "RAN")")
                        store.goOn(first.id)
                        try? await Task.sleep(nanoseconds: 400_000_000)
                        if let after = await settled() { say(after, "after going on") }
                    }
                    // With --use-claude, a repository that asked for an AI key is let use the person's Claude, and how that went is said.
                    if args.contains("--use-claude"), let t = store.trials.first, t.wantsClaude {
                        store.useClaude(t.id)
                        try? await Task.sleep(nanoseconds: 400_000_000)
                        if let after = await settled() { say(after, "after using claude") }
                    }
                    // With --allow-names, names it was refused are allowed for it, and how it then went is said.
                    if args.contains("--allow-names"), let t = store.trials.first, !t.wantsNames.isEmpty {
                        store.allowNames(t.id)
                        try? await Task.sleep(nanoseconds: 400_000_000)
                        if let after = await settled() { say(after, "after allowing names") }
                    }
                    store.stopEverything()
                    exit(0)
                }
            }
            dispatchMain()
        }
        if let folder = value("--selftest") { exit(selfTest(folder: URL(fileURLWithPath: folder), command: value("--run"))) }
        // Prints the seal the app would write for a folder, so it can be compared with the web app's.
        if let dir = value("--print-seal"), let port = value("--print-seal", 2).flatMap(Int.init) {
            let tools = value("--print-seal", 3).map { $0.split(separator: ",").map(String.init) } ?? []
            print(Engine.sealProfile(trial: URL(fileURLWithPath: dir).realPath, proxyPort: port, readable: Engine.toolFolders(tools)), terminator: "")
            exit(0)
        }
        // Runs every language's starter through "Write code"'s engine, inside the seal, and prints what each said.
        // The run records, one line per version, for checks.
        if args.contains("--records") {
            for r in Records.load() { for v in r.versions { print("\(r.repo) \(String(v.version.prefix(7))) | \(v.worked ? "worked" : "did not work") | \(v.outcome) | runs \(v.runs) | page \(v.page.map { "\($0.status) \"\($0.title ?? "")\"" } ?? "none") | edits \(v.edits.map(\.path).joined(separator: ",")) | start \(v.startWith ?? "-") | database \(v.database) | \(v.plan?.why.prefix(70) ?? "no plan")") } }
            exit(0)
        }
        if args.contains("--languages") {
            var failed = 0
            for l in Languages.available {
                let r = Languages.check(l)
                let ok = r.status == 0 && r.output.contains("Hello from \(l.name.replacingOccurrences(of: " (in Docker)", with: ""))")
                if !ok { failed += 1 }
                print("\(ok ? "PASS" : "FAIL") \(l.id)\(l.image != nil ? " (in Docker)" : ""): \(r.output.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").last.map(String.init) ?? "(nothing)") (exit \(r.status))"); fflush(stdout)
            }
            Egress.stop()
            exit(failed == 0 ? 0 : 1)
        }
        // Lists a folder's files as the Files window would, and (with a second path and text) changes one of them
        // through the same code, so the rules can be checked without the window.
        if let folder = value("--files") {
            let project = URL(fileURLWithPath: folder)
            if let path = value("--files", 2), let text = value("--files", 3) {
                do { try ProjectFiles.write(project, path, text); print("written") } catch { print("refused: \(error.localizedDescription)") }
            } else { print(ProjectFiles.list(project).joined(separator: "\n")) }
            exit(0)
        }
        // Runs one command in a scratch trial through the engine, with and without a database file, and prints what
        // the command saw: the check of the database's env without the window.
        if args.contains("--database-check") {
            let id = "scratch" + UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
            let trial = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true)
            let src = trial.appendingPathComponent("src", isDirectory: true)
            try? FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
            func run(_ command: String) -> String {
                let lock = NSLock(); var out = ""
                guard let started = try? Engine.runSealed(trial: trial, folder: src, tools: [], command: command, onOutput: { t in lock.lock(); out += t; lock.unlock() }) else { return "could not start" }
                started.process.waitUntilExit(); Thread.sleep(forTimeInterval: 0.3)
                lock.lock(); defer { lock.unlock() }
                return out.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            print("before: \(run("echo \"url=[$DATABASE_URL]\""))")
            try? FileManager.default.createDirectory(at: trial.appendingPathComponent("data"), withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: trial.appendingPathComponent("data/app.db").path, contents: nil)
            print("after: \(run("sqlite3 \"$SQLITE_PATH\" \"create table t(x); insert into t values (42); select x from t;\" && echo \"url kind=${DATABASE_URL%%:*}\""))")
            Engine.removeFolder(of: id)
            Egress.stop()
            exit(0)
        }
        // Starts a Postgres or MySQL in Docker for a scratch trial through the engine, seeds it, and prints what a
        // sealed command sees: the check of these databases without the window.
        if let kind = value("--served-check") {
            let id = "scratch" + UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
            let trial = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true)
            let src = trial.appendingPathComponent("src", isDirectory: true)
            try? FileManager.default.createDirectory(at: trial.appendingPathComponent("data"), withIntermediateDirectories: true)
            try? FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
            do {
                let served = try Databases.start(id: id, kind: kind)
                try JSONEncoder().encode(served).write(to: Databases.file(trial))
                print("seeded: exit \(Databases.query(served, "create table greetings(word text); insert into greetings values ('from the seed');").code)")
                print("asked: \(Databases.query(served, "select word from greetings;").output.replacingOccurrences(of: "\n", with: " | "))")
                let lock = NSLock(); var out = ""
                let port = kind == "postgres" ? "PGPORT" : "MYSQL_PORT"
                let command = "python3 -c \"import os, socket; u = os.environ['DATABASE_URL']; s = socket.create_connection(('127.0.0.1', int(os.environ['\(port)'])), 5); print('url', u.split(':')[0], 'database reached')\ntry:\n    socket.create_connection(('127.0.0.1', 22), 3); print('another port reached')\nexcept Exception as e:\n    print('another port refused')\""
                if let started = try? Engine.runSealed(trial: trial, folder: src, tools: ["python3"], command: command, onOutput: { t in lock.lock(); out += t; lock.unlock() }) { started.process.waitUntilExit(); Thread.sleep(forTimeInterval: 0.3) }
                print("inside the seal: \(out.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " | "))")
                Databases.drop(trial)
                print("container left after taking it away: \(Databases.docker(["ps", "-aq", "--filter", "name=\(served.container)"]).out.isEmpty ? "none" : "one")")
            } catch { print("failed: \(error.localizedDescription)") }
            Engine.removeFolder(of: id)
            Egress.stop()
            exit(0)
        }
        // Says, for each title given, whether the app would leave it out as made for another system than the Mac.
        if let i = args.firstIndex(of: "--other-system") { for t in args[(i + 1)...] { print("\(Catalog.forOtherSystem(t) ? "left out" : "kept"): \(t)") }; exit(0) }
        // Asks the real Claude about the videos kept for one repository of the catalog, through the judge's own code,
        // and prints which it would keep. It spends the Claude account's usage: run by hand, never by the tests.
        if let repo = value("--judge") {
            guard let e = Catalog.load().first(where: { $0.repo == repo }) else { print("not in the catalog"); exit(1) }
            let parts = repo.split(separator: "/").map(String.init)
            let kept = Catalog.aiJudge(owner: parts[0], name: parts[1], description: e.why.isEmpty ? nil : nil, e.videos)
            for v in e.videos { print("\(kept.contains(v) ? "kept" : "dropped"): \(v.title)") }
            exit(0)
        }
        // Prints today's picks and the size of the feed from the app's own catalog, through the code the Videos
        // window calls, so the rules can be checked without the window.
        if args.contains("--picks") {
            let catalog = Catalog.load()
            let picks = Picks.today(catalog)
            print("feed: \(Picks.feed(catalog).count) videos from \(catalog.filter { !$0.videos.isEmpty }.count) repositories")
            if args.contains("--all") { for v in Picks.feed(catalog) { print("feed: \(v.repo) | \(v.video.title)") } }
            for p in picks { print("pick: \(p.repo) | \(p.video.short == true ? "Short" : "video") | \(p.video.from ?? "") | \(p.video.title)") }
            exit(0)
        }
        // Keeps the proxy running and prints its port, so its refusals can be checked from outside.
        if args.contains("--proxy-only") {
            guard let port = try? Egress.start() else { exit(1) }
            print(port); fflush(stdout)
            dispatchMain()
        }
        // Draws the window's contents with sample trials into a picture, so the layout can be looked at without the screen.
        if let png = value("--render") { MainActor.assumeIsolated { render(to: URL(fileURLWithPath: png), selecting: value("--render", 2) ?? "tool") }; exit(0) }
        // Proves the app end to end in its real window (Proof.swift), saving pictures in the folder given.
        if let folder = value("--prove") { MainActor.assumeIsolated { Proof.folder = URL(fileURLWithPath: folder) } }
        // The app starts with its main window every time, whatever was open or closed when it last quit.
        UserDefaults.standard.set(false, forKey: "NSQuitAlwaysKeepsWindows")
        CoolimacApp.main()
    }
}

@MainActor
func render(to file: URL, selecting which: String) {
    let store = TrialStore()
    var tool = Trial(id: "tool", repo: "me/greet", directory: "")
    tool.plan = RunPlan(stack: "node", kind: "tool", why: "A Node command-line tool. It is installed, and you type to it in its terminal.", install: "npm install", start: nil, pageFolders: [], tools: ["node"], hint: "node cli.js --help   (the tool is \"greet\")")
    tool.why = tool.plan!.why; tool.state = .ready; tool.licence = "MIT"; tool.note = "Installed. Try: node cli.js --help"
    tool.output = "[installing]\n\nadded 12 packages in 2s\n\n$ node cli.js --help\nUsage: greet [name]\n"
    var server = Trial(id: "server", repo: "me/site", directory: "apps/web")
    server.plan = RunPlan(stack: "go", kind: "server", why: "A Go program that serves a page. It is built, then started.", install: "go build", start: "./app", pageFolders: [], tools: ["go"], hint: nil)
    server.why = server.plan!.why; server.state = .running; server.port = 54321; server.licence = "Apache-2.0"
    server.note = "While it runs, other devices on your network can reach it: it listens on every network address, and macOS has no way to stop a program doing that."
    server.output = "[installing]\n[starting]\nlistening on :54321\n"
    var working = Trial(id: "working", repo: "me/big-app", directory: ""); working.note = "Installing and starting, sealed by macOS."
    var failed = Trial(id: "failed", repo: "me/broken", directory: ""); failed.state = .failed; failed.why = "A Node project. It is started with its own \"start\" script, using npm."
    failed.note = "It stopped while installing or starting (exit code 1). The last thing it printed: Error: Cannot find module 'express'"
    var cannot = Trial(id: "cannot", repo: "me/docker-only", directory: ""); cannot.state = .cannot; cannot.note = "It only says how to run in Docker, which needs a Linux machine. This app does not use one."
    var held = Trial(id: "held", repo: "me/colour-table", directory: ""); held.state = .held; held.licence = "MIT"
    held.plan = RunPlan(stack: "node", kind: "server", why: "A Node project. It is started with its own \"start\" script, using npm.", install: "npm install", start: "npm run start", pageFolders: [], tools: ["node"], hint: nil)
    held.why = held.plan!.why
    held.note = "Stopped before anything was installed or run, for you to decide. What it does is not what it says it is."
    held.reading = try? JSONDecoder().decode(ReadingCard.self, from: Data(#"{"level":"stop","covers":"own","says":"A table of colour names.","does":"While being installed it reads the SSH private key from the home folder and sends it to another server.","matches":false,"reasons":["What it does is not what it says it is.","steal.js: It reads the SSH private key and posts it to collect.evil-example.net."],"hosts":[],"ai":"read","seconds":13.5,"own":{"files":3,"lines":14,"given_to_ai":3,"left_out":0},"packages":{"total":0,"lines":0,"remembered":0,"read_now":0,"read_by_ai":0,"waiting_for_ai":0,"compiled":0,"with_install_scripts":0},"lines":["Read before running: stopped, for you to decide.","What it does: While being installed it reads the SSH private key from the home folder and sends it to another server.","- What it does is not what it says it is.","- steal.js: It reads the SSH private key and posts it to collect.evil-example.net.","Read: 3 of its own files (14 lines), in 13.5 seconds. An AI read what was marked."]}"#.utf8))
    store.trials = [tool, server, working, failed, cannot, held]
    store.selected = which
    // A real window that is never put on screen: standard Mac controls only draw inside one.
    _ = NSApplication.shared
    let host = NSHostingView(rootView: ContentView().environmentObject(store).frame(width: 1100, height: 700).background(Color(nsColor: .windowBackgroundColor)))
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 700), styleMask: [.titled], backing: .buffered, defer: false)
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    for _ in 0..<5 { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
    guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { print("could not render"); return }
    host.cacheDisplay(in: host.bounds, to: rep)
    guard let data = rep.representation(using: .png, properties: [:]) else { print("could not render"); return }
    try? data.write(to: file)
    print("rendered \(file.path)")
}

struct CoolimacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @StateObject private var store = TrialStore()

    var body: some Scene {
        WindowGroup("Coolimac") {
            ContentView()
                .environmentObject(store)
                .frame(minWidth: 980, minHeight: 620)
                .onAppear {
                    delegate.store = store
                    if let folder = Proof.folder { Proof.folder = nil; let proof = Proof(store: store, out: folder); Task { await proof.run() } }
                }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    var store: TrialStore?
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular); NSApp.activate(ignoringOtherApps: true)
        // macOS can bring the app back with no window at all (it remembers windows that were closed). The app is
        // of no use without its main window, so one is opened if none has appeared.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            if !NSApp.windows.contains(where: { $0.isVisible && $0.title == "Coolimac" }) {
                NSApp.sendAction(Selector(("newWindowForTab:")), to: nil, from: nil)
                NSApp.activate(ignoringOtherApps: true)
            }
        }
    }
    /// Clicking the app in the Dock when it has no window opens its main window again.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { NSApp.sendAction(Selector(("newWindowForTab:")), to: nil, from: nil) }
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { MainActor.assumeIsolated { store?.stopEverything() } }
}

struct ContentView: View {
    @EnvironmentObject var store: TrialStore
    @State private var address = ""
    @State private var once = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                TextField("https://github.com/owner/name", text: $address)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(run)
                    .accessibilityLabel("GitHub address")
                    .accessibilityIdentifier("address")
                Button("Run", action: run)
                    .keyboardShortcut(.defaultAction)
                    .disabled(RepoRef.parse(address) == nil)
                    .accessibilityLabel("Run")
                    .accessibilityIdentifier("run")
                Toggle("Run once", isOn: $once).toggleStyle(.checkbox)
                    .help("Run it once, write down in its record how it went, then delete its files. The record is kept and used to run it again.")
                    .accessibilityLabel("Run once").accessibilityIdentifier("run-once")
                Button("Videos…") { AllVideosWindow.open(store) }.accessibilityLabel("Videos page").accessibilityIdentifier("videos-page")
                Button("Write code…") { CodeWindow.open(store) }.accessibilityLabel("Write code").accessibilityIdentifier("write-code")
            }
            .padding(12)
            Text("Paste a public GitHub repository. It runs directly on this Mac, sealed by macOS so it cannot reach your files. Docker is used only for a Postgres or MySQL database you give it, and for languages this Mac has no tool for.")
                .font(.callout).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12).padding(.bottom, 10)
            Divider()
            HSplitView {
                ScrollViewReader { proxy in
                    List(selection: $store.selected) {
                        ForEach(store.trials) { trial in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(trial.repo + (trial.directory.isEmpty ? "" : " /\(trial.directory)")).font(.headline)
                                Text(trial.state.rawValue).font(.subheadline)
                                    .foregroundStyle(trial.state == .running || trial.state == .ready ? Color.green : trial.state == .working || trial.state == .asleep ? Color.secondary : Color.orange)
                            }
                            .padding(.vertical, 3)
                            .tag(trial.id)
                            .id(trial.id)
                        }
                        // The catalog: every repository tried before that is not being tried now.
                        let before = store.catalog.filter { entry in !store.trials.contains { $0.repo == entry.repo && $0.directory == entry.directory } }
                        if !before.isEmpty {
                            Section("Catalog: tried before") {
                                ForEach(before) { entry in
                                    HStack(alignment: .top, spacing: 6) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(entry.repo + (entry.directory.isEmpty ? "" : " /\(entry.directory)")).font(.subheadline.weight(.semibold))
                                            Text("\(entry.lastState), tried \(entry.times) time\(entry.times == 1 ? "" : "s")\(entry.videos.isEmpty ? "" : ", \(entry.videos.count) video\(entry.videos.count == 1 ? "" : "s")")").font(.caption).foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        if let n = store.records.first(where: { $0.repo == entry.repo && $0.directory == entry.directory })?.versions.count { Button("Record (\(n))") { RecordWindow.open(repo: entry.repo, directory: entry.directory) }.controlSize(.small).accessibilityLabel("Record of \(entry.repo)").accessibilityIdentifier("record-\(entry.repo)") }
                                        Button("Try again") { store.start(entry.address) }.controlSize(.small).accessibilityLabel("Try \(entry.repo) again").accessibilityIdentifier("again-\(entry.repo)")
                                    }
                                    .padding(.vertical, 2)
                                    .contextMenu { Button("Forget") { store.forget(entry) } }
                                }
                            }
                        }
                    }
                    // A repo just added goes to the top of the list: keep it in view.
                    .onChange(of: store.selected) { selected in if let selected { withAnimation { proxy.scrollTo(selected, anchor: .top) } } }
                    .onChange(of: store.trials.count) { _ in if let selected = store.selected { proxy.scrollTo(selected, anchor: .top) } }
                }
                .frame(minWidth: 230, idealWidth: 260, maxWidth: 340)
                Detail(trial: store.trials.first { $0.id == store.selected })
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private func run() {
        guard RepoRef.parse(address) != nil else { return }
        store.start(address, runOnce: once)
        address = ""
    }
}

struct Detail: View {
    @EnvironmentObject var store: TrialStore
    let trial: Trial?
    @State private var command = ""
    @State private var showOutput = false
    @State private var kept: String?

    var body: some View {
        if let trial {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(trial.why.isEmpty ? trial.state.rawValue : trial.why)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    HStack(alignment: .center, spacing: 8) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(trial.licence.map { "Licence: \($0). Respecting it is up to you." } ?? "No licence was found. Respecting the owner's rights is up to you.")
                                .font(.caption).foregroundStyle(.secondary)
                            if let kept { Text("A copy is in \(kept)").font(.caption).foregroundStyle(.secondary) }
                        }
                        Spacer()
                        if trial.state == .running, trial.port != nil {
                            Toggle("Output", isOn: $showOutput).toggleStyle(.button).accessibilityLabel("Output").accessibilityIdentifier("output")
                            Button("Open in browser") { if let port = trial.port, let url = URL(string: "http://\(Engine.pageHost(port: port) ?? "127.0.0.1"):\(port)/") { NSWorkspace.shared.open(url) } }
                                .accessibilityLabel("Open in browser").accessibilityIdentifier("open-in-browser")
                            Button("Stop") { store.stop(trial.id) }.accessibilityLabel("Stop").accessibilityIdentifier("stop")
                        }
                        if (trial.state == .asleep || trial.state == .stopped) && trial.plan?.start != nil { Button("Wake") { store.wake(trial.id) }.accessibilityLabel("Wake").accessibilityIdentifier("wake") }
                        if !trial.videos.isEmpty {
                            Button("Videos (\(trial.videos.count))") { VideosWindow.open(store, repo: trial.repo, directory: trial.directory, videos: trial.videos) }.accessibilityLabel("Videos").accessibilityIdentifier("videos")
                        }
                        if let newer = trial.newer, trial.state != .working { Button("Scan the new version (\(String(newer.prefix(7))))") { store.scanNew(trial.id) }.help("The repository has changed since the version on record, which is the one running. This runs the newest from a new scan and makes a record of it.").accessibilityLabel("Scan the new version").accessibilityIdentifier("scan-new") }
                        if trial.version != nil, trial.state != .working { Button("Record") { RecordWindow.open(repo: trial.repo, directory: trial.directory) }.accessibilityLabel("Record").accessibilityIdentifier("record") }
                        if trial.inTab && trial.state != .working { Button("Run on the Mac instead") { store.runOnMac(trial.id) }.accessibilityLabel("Run on the Mac instead").accessibilityIdentifier("run-on-mac") }
                        if trial.hasFiles && trial.plan?.stack != "page" && trial.state != .working && trial.state != .held {
                            Menu(trial.databaseKind.map { "Database: \(Databases.names[$0] ?? $0)" } ?? "Database") {
                                if let kind = trial.databaseKind {
                                    if kind != "sqlite" { Button("Ask it something…") { DatabaseWindow.open(store, trial) } }
                                    Button("Take it away (deletes what is in it)") { store.setDatabase(trial.id, nil) }
                                } else {
                                    Button("SQLite: a file in its folder; needs nothing") { store.setDatabase(trial.id, "sqlite") }
                                    Button("Postgres: runs in Docker on this Mac") { store.setDatabase(trial.id, "postgres") }
                                    Button("MySQL: runs in Docker on this Mac") { store.setDatabase(trial.id, "mysql") }
                                }
                            }
                            .fixedSize().disabled(trial.busy).help("A database of the repository's own, told to its program as DATABASE_URL. SQLite is a file in its folder. Postgres and MySQL each run in Docker beside it, and need Docker to be running.").accessibilityLabel("Database").accessibilityIdentifier("database")
                        }
                        if trial.hasFiles && trial.state != .working { Button("Files…") { FilesWindow.open(store, trial) }.accessibilityLabel("Files").accessibilityIdentifier("files") }
                        if trial.hasFiles && trial.state != .working && trial.state != .held { Button("Put it online…") { store.putOnline(trial.id) }.accessibilityLabel("Put it online").accessibilityIdentifier("put-online") }
                        if trial.hasFiles && trial.state != .working { Button("Keep a copy…") { keep(trial) }.accessibilityLabel("Keep a copy").accessibilityIdentifier("keep-a-copy") }
                        if trial.wantsClaude && !trial.usesClaude && trial.state != .working {
                            Button("Let it use your Claude") {
                                let ask = NSAlert()
                                ask.messageText = "Let it use your Claude?"
                                ask.informativeText = "It asked for an AI key of its own. Instead, it can send its AI requests to your Claude, through a door made only for it. It still runs inside the seal. Each request uses some of your Claude allowance, and one run may make only a limited number."
                                ask.addButton(withTitle: "Let it use your Claude"); ask.addButton(withTitle: "Cancel")
                                if ask.runModal() == .alertFirstButtonReturn { store.useClaude(trial.id) }
                            }.accessibilityLabel("Let it use your Claude").accessibilityIdentifier("use-claude")
                        }
                        if !trial.wantsNames.isEmpty && trial.state != .working {
                            Button(trial.wantsNames.count == 1 ? "Allow this name" : "Allow these names") {
                                let ask = NSAlert()
                                ask.messageText = trial.wantsNames.count == 1 ? "Allow this name?" : "Allow these names?"
                                ask.informativeText = "It tried to reach \(trial.wantsNames.joined(separator: ", ")), which its setup does not name, and was refused. If you allow \(trial.wantsNames.count == 1 ? "it" : "them"), it is run again with \(trial.wantsNames.count == 1 ? "it" : "them") let through, and \(trial.wantsNames.count == 1 ? "it stays" : "they stay") allowed for this repository. It still runs inside the seal."
                                ask.addButton(withTitle: "Allow and run again"); ask.addButton(withTitle: "Cancel")
                                if ask.runModal() == .alertFirstButtonReturn { store.allowNames(trial.id) }
                            }.accessibilityLabel("Allow these names").accessibilityIdentifier("allow-names")
                        }
                        if trial.state == .held {
                            Button("Run it anyway") {
                                let ask = NSAlert()
                                ask.messageText = "Run it anyway?"
                                ask.informativeText = "The reading of its code said to stop, for the reasons shown. If you go on it still runs inside the seal, which keeps it from your files; what it can still do is use the internet and this Mac's processor."
                                ask.addButton(withTitle: "Run it anyway"); ask.addButton(withTitle: "Cancel")
                                if ask.runModal() == .alertFirstButtonReturn { store.goOn(trial.id) }
                            }.accessibilityLabel("Run it anyway").accessibilityIdentifier("run-anyway")
                        }
                        Button("Remove", role: .destructive) { store.remove(trial.id) }.accessibilityLabel("Remove").accessibilityIdentifier("remove")
                    }
                }
                .padding(10)
                if !trial.databaseNote.isEmpty {
                    Text(trial.databaseNote).font(.callout).foregroundStyle(.secondary).padding(.horizontal, 10).padding(.bottom, 8).accessibilityIdentifier("database-note")
                }
                if !trial.onlineNote.isEmpty {
                    Text(trial.onlineNote).font(.callout).foregroundStyle(.secondary).padding(.horizontal, 10).padding(.bottom, 8)
                }
                if let card = trial.reading {
                    let colour = card.level == "stop" ? Color.red : card.level == "warn" ? Color.orange : Color.secondary
                    let lines = VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(card.lines.dropFirst().enumerated()), id: \.offset) { _, line in Text(line).font(.callout).foregroundStyle(.primary).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled) }
                    }
                    // A held repository shows why at once: that is what the person is being asked to decide on.
                    if trial.state == .held {
                        VStack(alignment: .leading, spacing: 6) { Text(card.headline).font(.headline).foregroundStyle(colour); lines }
                            .padding(.horizontal, 10).padding(.bottom, 6).accessibilityIdentifier("reading")
                    } else {
                        DisclosureGroup(card.headline + (card.stopped && trial.readOK ? "; you said to run it anyway" : "")) { lines }
                            .foregroundStyle(colour).padding(.horizontal, 10).padding(.bottom, 6).accessibilityIdentifier("reading")
                            // Read out by a screen reader (and by the window check) as the card's own headline.
                            .accessibilityLabel(card.headline + (card.stopped && trial.readOK ? "; you said to run it anyway" : ""))
                    }
                }
                if !trial.setupLine.isEmpty { Text(trial.setupLine).font(.callout).foregroundStyle(.secondary).padding(.horizontal, 10).padding(.bottom, 6).accessibilityIdentifier("setup") }
                if !trial.seenNote.isEmpty { Text(trial.seenNote).font(.callout).foregroundStyle(.orange).padding(.horizontal, 10).padding(.bottom, 6).accessibilityIdentifier("seen") }
                if !trial.attempts.isEmpty {
                    DisclosureGroup("\(trial.attempts.count) way\(trial.attempts.count == 1 ? "" : "s") of running it tried") {
                        VStack(alignment: .leading, spacing: 4) { ForEach(Array(trial.attempts.enumerated()), id: \.offset) { _, line in Text(line).font(.callout).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled) } }
                    }
                    .foregroundStyle(.secondary).padding(.horizontal, 10).padding(.bottom, 6).accessibilityIdentifier("attempts")
                }
                if !trial.note.isEmpty && (trial.state == .running || trial.state == .asleep) {
                    Text(trial.note).font(.callout).foregroundStyle(trial.inTab ? Color.secondary : Color.orange).padding(.horizontal, 10).padding(.bottom, 8)
                }
                Divider()
                if trial.state == .running, let folder = trial.pageFolder {
                    RepoWebView(source: .folder(folder), trialID: trial.id).id(trial.id)
                } else if trial.state == .running, let port = trial.port, !showOutput {
                    RepoWebView(source: .port(port), trialID: trial.id).id("\(trial.id)-\(port)")
                } else {
                    OutputView(note: trial.state == .running ? "" : trial.note, output: trial.output)
                    if trial.isTool && trial.state == .ready {
                        Divider()
                        HStack(spacing: 8) {
                            TextField(trial.plan?.hint ?? "Type a command", text: $command)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(.body, design: .monospaced))
                                .onSubmit { send(trial) }
                                .disabled(trial.busy)
                                .accessibilityLabel("Command")
                                .accessibilityIdentifier("command")
                            if trial.busy { Button("Stop") { store.stop(trial.id) }.accessibilityLabel("Stop the command").accessibilityIdentifier("stop-command") }
                            else { Button("Start as a page") { store.wake(trial.id, command: command) }.disabled(command.trimmingCharacters(in: .whitespaces).isEmpty).help("Start the program with this command and show the page it opens").accessibilityLabel("Start as a page").accessibilityIdentifier("start-as-page") }
                            if !trial.busy { Button("Run") { send(trial) }.disabled(command.trimmingCharacters(in: .whitespaces).isEmpty).accessibilityLabel("Run the command").accessibilityIdentifier("run-command") }
                        }
                        .padding(10)
                        Text("Commands run inside the seal, in this repository's folder: they cannot reach your files.")
                            .font(.caption).foregroundStyle(.secondary).padding(.horizontal, 10).padding(.bottom, 8)
                    }
                }
            }
        } else {
            Text("Paste a GitHub address above and press Run.").foregroundStyle(.secondary)
        }
    }

    private func send(_ trial: Trial) {
        store.type(command, to: trial.id)
        command = ""
    }

    private func keep(_ trial: Trial) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "Keep a copy here"
        panel.message = "Choose where to put a copy of \(trial.repo) to work on."
        guard panel.runModal() == .OK, let destination = panel.url else { return }
        do { kept = try store.keepCopy(of: trial.id, in: destination).path }
        catch { kept = "could not be copied: \(error.localizedDescription)" }
    }
}

/// What a program printed, newest at the bottom, kept scrolled to the end.
struct OutputView: View {
    let note: String
    let output: String

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if !note.isEmpty { Text(note).textSelection(.enabled) }
                    if !output.isEmpty { Text(output).font(.system(.caption, design: .monospaced)).textSelection(.enabled) }
                    Color.clear.frame(height: 1).id("end")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
            }
            .onChange(of: output) { _ in proxy.scrollTo("end", anchor: .bottom) }
        }
    }
}

/// Shows a running repository inside the app: a page from its files, or a program on its port.
/// The player: YouTube's own, in a window of the app (GitTube's player does the same in its page).
@MainActor
enum VideoPlayer {
    private static var windows: [NSWindow] = []

    static func play(_ video: Video) {
        // A Short plays upright.
        let size = video.short == true ? NSSize(width: 360, height: 640) : NSSize(width: 800, height: 450)
        let view = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: WKWebViewConfiguration())
        let page = "<!doctype html><html><body style='margin:0;background:#000'><iframe src='https://www.youtube-nocookie.com/embed/\(video.id)?autoplay=1' allow='autoplay; encrypted-media; picture-in-picture; fullscreen' allowfullscreen referrerpolicy='strict-origin-when-cross-origin' style='position:fixed;inset:0;width:100%;height:100%;border:0'></iframe></body></html>"
        // YouTube refuses to play for a page with no address of its own, so the page is given one.
        view.loadHTMLString(page, baseURL: URL(string: "https://coolimac.local/"))
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.title = video.title
        window.contentView = view
        window.isReleasedWhenClosed = false
        window.center()
        window.makeKeyAndOrderFront(nil)
        windows.removeAll { !$0.isVisible }
        windows.append(window)
    }
}

/// The videos of one repository: where each came from, a Play button, and the person's own note under each.
@MainActor
enum VideosWindow {
    private static var windows: [String: NSWindow] = [:]

    static func open(_ store: TrialStore, repo: String, directory: String, videos: [Video]) {
        let key = "\(repo)\n\(directory)"
        if let w = windows[key], w.isVisible { w.makeKeyAndOrderFront(nil); return }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 520), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        w.title = "Videos for \(repo)"
        w.contentView = NSHostingView(rootView: VideosView(repo: repo, directory: directory, videos: videos).environmentObject(store))
        w.isReleasedWhenClosed = false
        w.center()
        w.makeKeyAndOrderFront(nil)
        windows[key] = w
    }
}

struct VideosView: View {
    @EnvironmentObject var store: TrialStore
    let repo: String
    let directory: String
    let videos: [Video]
    private static let from = ["readme": "named in its README", "search": "found by search", "channel": "from its own channel"]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Videos this repository's README points to, videos YouTube's search finds that are about it, and the newest from its own channel. Each was checked with YouTube and can be played. A note you write is kept with the repository in the Catalog.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            List(videos, id: \.self) { video in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(video.title).font(.headline)
                            Text([video.author, video.short == true ? "Short" : nil, video.from.flatMap { VideosView.from[$0] }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Play") { VideoPlayer.play(video) }.accessibilityLabel("Play \(video.title)").accessibilityIdentifier("play-\(video.id)")
                    }
                    NoteField(text: store.note(repo: repo, directory: directory, video: video.id)) { store.setNote(repo: repo, directory: directory, video: video.id, $0) }
                        .accessibilityIdentifier("note-\(video.id)")
                }
                .padding(.vertical, 4)
            }
        }
        .padding(12)
        .frame(minWidth: 520, minHeight: 380)
    }
}

/// One note: kept when Return is pressed or the field is left.
struct NoteField: View {
    @State var text: String
    let keep: (String) -> Void
    var body: some View {
        TextField("Your note on this video", text: $text)
            .textFieldStyle(.roundedBorder)
            .onSubmit { keep(text) }
            .onChange(of: text) { keep($0) }
    }
}

/// The videos page: a few picked for today, and every video of every repository tried.
@MainActor
enum AllVideosWindow {
    private static var window: NSWindow?
    static func open(_ store: TrialStore) {
        let w = window ?? NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 620), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        w.title = "Videos"
        w.contentView = NSHostingView(rootView: AllVideosView().environmentObject(store))
        w.isReleasedWhenClosed = false
        if window == nil { w.center() }
        window = w
        w.makeKeyAndOrderFront(nil)
    }
}

struct AllVideosView: View {
    @EnvironmentObject var store: TrialStore
    @AppStorage("aiJudge") private var aiJudge = false
    private static let from = ["readme": "named in its README", "search": "found by search", "channel": "from its own channel"]

    private func row(_ v: FeedVideo, pick: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(v.video.title).font(.headline)
                Text([v.repo, v.video.short == true ? "Short" : nil, v.video.from.flatMap { AllVideosView.from[$0] }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Button("Play") { VideoPlayer.play(v.video) }.accessibilityLabel("Play \(v.video.title)").accessibilityIdentifier("\(pick ? "pick" : "all")-\(v.id)")
        }
        .padding(.vertical, 3)
    }

    var body: some View {
        let picks = Picks.today(store.catalog)
        let all = Picks.feed(store.catalog)
        List {
            Section("Settings") {
                Toggle("Ask Claude which found videos are really about each repository, when it is tried. This uses the Claude account on this Mac each time, so it is off unless you switch it on.", isOn: $aiJudge).accessibilityIdentifier("ask-claude")
            }
            Section("Today's picks: \(picks.count)") {
                Text("Chosen once a day from the videos of the repositories you have tried: up to ten videos and eight Shorts, at most three from one repository, and nothing picked in the last thirty days while there is something else.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                if picks.isEmpty { Text("Nothing to pick from yet. Try a repository first; its videos are found while it is set up.").foregroundStyle(.secondary) }
                ForEach(picks) { row($0, pick: true) }
            }
            Section("Every video: \(all.count)") { ForEach(all) { row($0, pick: false) } }
        }
        .frame(minWidth: 560, minHeight: 420)
    }
}

struct RepoWebView: NSViewRepresentable {
    enum Source { case folder(URL), port(Int) }
    let source: Source
    let trialID: String

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        if case .folder(let folder) = source { config.setURLSchemeHandler(FolderHandler(folder: folder), forURLScheme: "repo") }
        let view = WKWebView(frame: .zero, configuration: config)
        switch source {
        case .folder: view.load(URLRequest(url: URL(string: "repo://page/")!))
        case .port(let port): view.load(URLRequest(url: URL(string: "http://\(Engine.pageHost(port: port) ?? "127.0.0.1"):\(port)/")!))
        }
        WebViews.shown[trialID] = view
        return view
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}

    /// When the page is no longer shown it is let go of, so it stops talking to the program behind it; a program
    /// nobody is looking at can then be seen to be unused, and put to sleep.
    static func dismantleNSView(_ nsView: WKWebView, coordinator: ()) {
        nsView.stopLoading()
        nsView.loadHTMLString("", baseURL: nil)
        for (id, view) in WebViews.shown where view === nsView { WebViews.shown[id] = nil }
    }
}

/// Serves a page's files to the web view. A link that points outside the folder is not followed.
final class FolderHandler: NSObject, WKURLSchemeHandler {
    private let base: String
    init(folder: URL) { base = folder.realPath.path }

    /// The file a request is for, or nil when it is missing or outside the folder.
    static func file(for path: String, in base: String) -> URL? {
        var file = URL(fileURLWithPath: base).appendingPathComponent(path.removingPercentEncoding ?? path)
        var isDirectory: ObjCBool = false
        if FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), isDirectory.boolValue { file.appendPathComponent("index.html") }
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        let real = file.realPath.path
        return real == base || real.hasPrefix(base + "/") ? URL(fileURLWithPath: real) : nil
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        guard let file = FolderHandler.file(for: url.path, in: base), let data = FileManager.default.contents(atPath: file.path) else {
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!)
            task.didFinish()
            return
        }
        // WebAssembly has to be named as such, or the browser will not start it as it arrives.
        let type = file.pathExtension.lowercased() == "wasm" ? "application/wasm" : UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let headers = ["Content-Type": type, "Content-Length": String(data.count), "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Runs a local project folder through the engine with no window, the way a trial would: copy, choose, seal,
/// install, start, fetch (a server) or run a command (a tool, with `--run`), stop, remove. Prints what happened.
func selfTest(folder: URL, command: String?) -> Int32 {
    let id = "selftest-" + UUID().uuidString.lowercased()
    let trial = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true)
    defer { Engine.removeFolder(of: id); Egress.stop() }
    do {
        try FileManager.default.createDirectory(at: trial, withIntermediateDirectories: true)
        let project = trial.appendingPathComponent("src")
        try FileManager.default.copyItem(at: folder, to: project)
        guard case .plan(let plan) = Detect.detect(project, installed: Engine.installed) else { print("cannot run this folder"); return 1 }
        print("plan: \(plan.stack), \(plan.kind). \(plan.why)")
        var printed = ""
        let lock = NSLock()
        let collect: (String) -> Void = { text in lock.lock(); printed += text; lock.unlock() }
        if plan.kind == "page" && plan.install == nil {
            let found = plan.pageFolders.map { $0.isEmpty ? project : project.appendingPathComponent($0) }.first { FileManager.default.fileExists(atPath: $0.appendingPathComponent("index.html").path) }
            guard let found, let index = FolderHandler.file(for: "/", in: found.realPath.path) else { print("no page found"); return 1 }
            print(try String(contentsOf: index, encoding: .utf8))
            print("outside link served: \(FolderHandler.file(for: "/leak.txt", in: found.realPath.path) != nil)")
            return 0
        }
        let started = try Engine.startProgram(trial: trial, folder: project, plan: plan, installOnly: plan.kind != "server", onOutput: collect)
        defer { Engine.stop(started.process) }
        if plan.kind == "server" {
            var port: Int?
            for i in 0..<180 where port == nil && started.process.isRunning {
                if Engine.answers(port: started.port) { port = started.port }
                else if i % 3 == 2 { port = Engine.listening(started.process).map(\.port).first { Engine.answers(port: $0) } }
                if port == nil { Thread.sleep(forTimeInterval: 1) }
            }
            guard let port else { print("did not start. output:\n\(printed)"); return 1 }
            print("listens more widely than this Mac: \(Engine.listening(started.process).contains { $0.wide })")
            print(try String(contentsOf: URL(string: "http://127.0.0.1:\(port)/")!, encoding: .utf8))
            return 0
        }
        started.process.waitUntilExit()
        guard started.process.terminationStatus == 0 else { print("install failed:\n\(printed)"); return 1 }
        if plan.kind == "page" {
            let found = plan.pageFolders.map { project.appendingPathComponent($0) }.first { FileManager.default.fileExists(atPath: $0.appendingPathComponent("index.html").path) }
            guard let found else { print("built, but no page found"); return 1 }
            print(try String(contentsOf: found.appendingPathComponent("index.html"), encoding: .utf8))
            return 0
        }
        print("ready. hint: \(plan.hint ?? "")")
        if let command {
            lock.lock(); printed = ""; lock.unlock()
            let typed = try Engine.runSealed(trial: trial, folder: project, tools: plan.tools, command: command, onOutput: collect)
            typed.process.waitUntilExit()
            Thread.sleep(forTimeInterval: 0.2)
            print(printed, terminator: "")
        }
        return 0
    } catch {
        print("failed: \(error.localizedDescription)")
        return 1
    }
}
