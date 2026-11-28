// The list of repositories being tried, and what happens to each: fetch, choose, run, type to, keep, stop, remove.
import Foundation
import SwiftUI

enum TrialState: String {
    case working = "Working"
    case running = "Running"
    case ready = "Ready: type to it"
    case stopped = "Ran and stopped"
    case failed = "Failed"
    case cannot = "Cannot run here"
    /// It ran, nobody used it for a while, and its program was stopped to free memory; its files are kept.
    case asleep = "Asleep"
}

struct Trial: Identifiable {
    let id: String
    var repo: String
    var directory: String
    var licence: String?
    var why: String = ""
    var state: TrialState = .working
    var note: String = "Reading the repository."
    var plan: RunPlan?
    /// A page's folder, or a running program's port.
    var pageFolder: URL?
    var port: Int?
    var output: String = ""
    /// A command typed to a tool is running.
    var busy: Bool = false

    /// Whether it has been given a SQLite database of its own (a file in its folder).
    var database = false
    /// The YouTube videos its README points to that exist and can be played.
    var videos: [Video] = []
    /// The branch that was fetched.
    var branch = "main"
    /// Said when putting it online could not be handed to the web app.
    var onlineNote = ""
    /// What was pasted, kept so it can be tried again another way.
    var address = ""
    /// The person asked for the way that runs on the Mac, though the browser tab would do.
    var onMac = false
    var inTab: Bool { plan?.kind == "tab" }
    var isTool: Bool { plan?.kind == "tool" || (plan != nil && plan?.stack != "page" && state == .ready) }
    var hasFiles: Bool { plan != nil && state != .cannot }
}

@MainActor
final class TrialStore: ObservableObject {
    @Published var trials: [Trial] = []
    @Published var selected: String?
    private var processes: [String: Process] = [:]

    /// Folders left by a run of the app that did not close properly (a crash, a forced quit) are removed at start:
    /// nothing in the list refers to them any more.
    init() {
        // Nothing is running when the app starts, whatever the catalog was last told.
        var changed = false
        for i in catalog.indices where catalog[i].lastState == TrialState.running.rawValue || catalog[i].lastState == TrialState.working.rawValue { catalog[i].lastState = TrialState.stopped.rawValue; changed = true }
        if changed { Catalog.save(catalog) }
        // Done off to the side, so a large leftover does not hold up the window. New trials get new names.
        let left = (try? FileManager.default.contentsOfDirectory(atPath: Engine.trialsRoot.path)) ?? []
        Task.detached { for name in left { Engine.removeFolder(of: name) } }
    }

    /// What the code being run from "Write code" has printed, and whether it is still running.
    @Published var codeOutput = ""
    @Published var codeBusy = false
    var codeProcess: Process?

    /// Every repository that has been tried, kept between runs of the app (GitTube's catalog).
    @Published var catalog: [CatalogEntry] = Catalog.load()

    private func update(_ id: String, _ change: (inout Trial) -> Void) {
        guard let i = trials.firstIndex(where: { $0.id == id }) else { return }
        let before = (trials[i].state, trials[i].videos.count, trials[i].why)
        change(&trials[i])
        // A failure the program's own output explains in its own terms gets a plain reason in front.
        if before.0 != .failed, trials[i].state == .failed, let reason = TrialStore.plainReason(String(trials[i].output.suffix(12000))), !trials[i].note.hasPrefix(reason) { trials[i].note = "\(reason) What it printed: \(trials[i].note)" }
        if before != (trials[i].state, trials[i].videos.count, trials[i].why) { remember(trials[i]) }
    }

    /// A plain reason for a failure that the program's own output names in its own terms, or nil (the same as the web app's).
    static func plainReason(_ output: String) -> String? {
        func first(_ pattern: String) -> String? {
            guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]), let m = re.firstMatch(in: output, range: NSRange(output.startIndex..., in: output)) else { return nil }
            return Range(m.range(at: m.numberOfRanges > 1 ? 1 : 0), in: output).map { String(output[$0]) }
        }
        if first("EBADPLATFORM|npm error notsup") != nil { return "One of the packages it needs is made for another system than the Mac (the package itself says so), so it cannot be installed here." }
        if first("could not create temp file .*rustup|toolchain '[^']+' is not installed") != nil {
            let want = first("syncing channel updates for ([\\w.-]+?)-(?:aarch64|x86_64)") ?? first("toolchain '([^'-]+)")
            return "It asks for a version of Rust this Mac does not have\(want.map { " (\($0))" } ?? ""). Coolimac does not install Rust versions; you can, with: rustup toolchain install \(want ?? "<the version it names>")"
        }
        return nil
    }

    /// Notes a trial in the catalog: made on its first try, brought up to date as the try goes on.
    private func remember(_ t: Trial, started: Bool = false) {
        let key = "\(t.repo)\n\(t.directory)"
        var entry = catalog.first { $0.id == key } ?? CatalogEntry(address: t.address, repo: t.repo, directory: t.directory, why: "", licence: nil, lastState: t.state.rawValue, times: 0, triedAt: Date(), videos: [])
        if started { entry.times += 1; entry.triedAt = Date() }
        if !t.address.isEmpty { entry.address = t.address }
        if !t.why.isEmpty { entry.why = t.why }
        entry.licence = t.licence ?? entry.licence
        entry.lastState = t.state.rawValue
        if !t.videos.isEmpty { entry.videos = t.videos }
        catalog.removeAll { $0.id == key }
        catalog.insert(entry, at: 0)
        catalog.sort { $0.triedAt > $1.triedAt }
        Catalog.save(catalog)
    }
    /// Keeps (or, with empty text, drops) the person's note on one of a repository's videos.
    func setNote(repo: String, directory: String, video: String, _ text: String) {
        guard let i = catalog.firstIndex(where: { $0.repo == repo && $0.directory == directory }) else { return }
        var notes = catalog[i].notes ?? [:]
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { notes[video] = nil } else { notes[video] = String(text.prefix(2000)) }
        catalog[i].notes = notes
        Catalog.save(catalog)
    }
    func note(repo: String, directory: String, video: String) -> String { catalog.first { $0.repo == repo && $0.directory == directory }?.notes?[video] ?? "" }
    func forget(_ entry: CatalogEntry) { catalog.removeAll { $0.id == entry.id }; Catalog.save(catalog) }
    private func exists(_ id: String) -> Bool { trials.contains { $0.id == id } }
    private func folder(_ id: String) -> URL { Engine.trialsRoot.appendingPathComponent(id, isDirectory: true) }
    private func project(_ trial: Trial) -> URL {
        let src = folder(trial.id).appendingPathComponent("src")
        return trial.directory.isEmpty ? src : src.appendingPathComponent(trial.directory)
    }
    private func append(_ id: String, _ text: String) {
        update(id) { $0.output = String(($0.output + text).suffix(80_000)) }
    }

    /// `onMac` asks for the way that installs and starts it on the Mac, though the browser tab would do.
    func start(_ input: String, onMac: Bool = false) {
        guard let ref = RepoRef.parse(input) else { return }
        let id = UUID().uuidString.lowercased()
        var trial = Trial(id: id, repo: "\(ref.owner)/\(ref.repo)", directory: ref.directory)
        trial.address = input
        trial.onMac = onMac
        trials.insert(trial, at: 0)
        remember(trial, started: true)
        selected = id
        Task {
            do { try await run(id: id, ref: ref) }
            catch { update(id) { $0.state = .failed; $0.note = error.localizedDescription } }
        }
    }

    private func run(id: String, ref: RepoRef) async throws {
        let facts = try await Engine.facts(ref)
        update(id) { $0.licence = facts.licence; $0.branch = facts.branch; $0.note = "Downloading." }
        try await Engine.download(ref, branch: facts.branch, into: folder(id))
        guard let trial = trials.first(where: { $0.id == id }) else { Engine.removeFolder(of: id); return }
        let dir = project(trial)
        // Videos its README points to, looked up while it is being set up.
        // (With a stand-in for GitHub, in the tests and proofs, YouTube is not asked.)
        let standIn = ProcessInfo.processInfo.environment["COOLIMAC_GITHUB_API"] != nil
        Task { let videos = await Catalog.findVideos(dir, owner: standIn ? nil : ref.owner, name: standIn ? nil : ref.repo, description: facts.description); if !videos.isEmpty { update(id) { $0.videos = videos } } }
        switch Detect.detect(dir, installed: Engine.installed, tab: !trial.onMac) {
        case .cannot(let reason):
            update(id) { $0.state = .cannot; $0.note = reason }
            Engine.removeFolder(of: id)
        case .plan(let plan):
            update(id) { $0.plan = plan; $0.why = plan.why }
            if plan.kind == "page" && plan.install == nil { showPage(id, dir, plan); return }
            // A server and a project run in the browser tab are both something that answers on a port; the second
            // is the app's own small server handing the repository's files to the page.
            let serves = plan.kind == "server" || plan.kind == "tab"
            update(id) { $0.note = plan.kind == "tab" ? "Preparing it for the browser tab. Nothing is installed into it." : serves ? "Installing and starting, sealed by macOS." : "Installing, sealed by macOS." }
            let started = try Engine.startProgram(trial: folder(id), folder: dir, plan: plan, installOnly: !serves) { [weak self] text in
                Task { @MainActor in self?.append(id, text) }
            }
            processes[id] = started.process
            if serves { await waitForServer(id, started) } else { await waitForInstall(id, started, dir, plan) }
        }
    }

    private func showPage(_ id: String, _ dir: URL, _ plan: RunPlan) {
        let found = plan.pageFolders.map { $0.isEmpty ? dir : dir.appendingPathComponent($0) }.first { FileManager.default.fileExists(atPath: $0.appendingPathComponent("index.html").path) }
        guard let found else {
            update(id) { $0.state = .failed; $0.note = "It was built, but no page (index.html) was found in \(plan.pageFolders.map { $0.isEmpty ? "its folder" : $0 }.joined(separator: ", "))." }
            return
        }
        update(id) { $0.pageFolder = found; $0.state = .running; $0.note = "" }
    }

    private func lastLines(_ id: String) -> String {
        (trials.first { $0.id == id }?.output ?? "").split(separator: "\n").suffix(3).joined(separator: " | ")
    }

    private func waitForInstall(_ id: String, _ started: Engine.Started, _ dir: URL, _ plan: RunPlan) async {
        for _ in 0..<3600 {
            guard exists(id) else { Engine.stop(started.process); return }
            if !started.process.isRunning { break }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        let timedOut = started.process.isRunning
        Engine.stop(started.process)
        processes[id] = nil
        guard exists(id) else { return }
        if timedOut { update(id) { $0.state = .failed; $0.note = "Installing took more than thirty minutes and was stopped." }; return }
        let code = started.process.terminationStatus
        guard code == 0 else { let last = lastLines(id); update(id) { $0.state = .failed; $0.note = "Installing failed (exit code \(code)). The last thing it printed: \(last)" }; return }
        if plan.kind == "page" { showPage(id, dir, plan); return }
        update(id) { $0.state = .ready; $0.note = plan.hint.map { "Installed. Try: \($0)" } ?? "Installed. Type a command to use it." }
    }

    /// Putting a repository on a server of the person's own is the web app's work (servers, deployments, addresses):
    /// this hands the repository to it, opened in the browser at its "Put it online" form.
    func putOnline(_ id: String) {
        guard let trial = trials.first(where: { $0.id == id }) else { return }
        let webApp = 8389
        guard Engine.answers(port: webApp) else {
            update(id) { $0.onlineNote = "Putting it online is done by the Coolimac web app, which is not running. Start it (node bin/coolify.ts in the project folder), then press this again." }
            return
        }
        var parts = URLComponents(string: "http://127.0.0.1:\(webApp)/")!
        parts.queryItems = [URLQueryItem(name: "online", value: trial.repo), URLQueryItem(name: "branch", value: trial.branch), URLQueryItem(name: "dir", value: trial.directory.isEmpty ? "/" : "/" + trial.directory), URLQueryItem(name: "stack", value: trial.plan?.stack ?? "")]
        update(id) { $0.onlineNote = "" }
        if let url = parts.url { NSWorkspace.shared.open(url) }
    }

    /// Gives a tried repository a SQLite database (a file in its own folder, told to its program as DATABASE_URL and
    /// SQLITE_PATH from its next start; a `db/seed.sql` in the repository is run into it once), or takes it away,
    /// which deletes the file. A running program is started again so that it sees the change.
    func setDatabase(_ id: String, _ on: Bool) {
        guard let trial = trials.first(where: { $0.id == id }), let plan = trial.plan, plan.stack != "page", trial.state != .working, !trial.busy else { return }
        let data = folder(id).appendingPathComponent("data", isDirectory: true)
        let file = data.appendingPathComponent("app.db")
        if on {
            guard !FileManager.default.fileExists(atPath: file.path) else { update(id) { $0.database = true }; return }
            try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: file.path, contents: nil)
            update(id) { $0.database = true }
            let wasRunning = trial.state == .running && trial.port != nil
            if wasRunning { stop(id) }
            if FileManager.default.fileExists(atPath: project(trial).appendingPathComponent("db/seed.sql").path) { type("sqlite3 \"$SQLITE_PATH\" < db/seed.sql", to: id) }
            if wasRunning { Task { while trials.first(where: { $0.id == id })?.busy == true { try? await Task.sleep(nanoseconds: 300_000_000) }; wake(id) } }
        } else {
            let wasRunning = trial.state == .running && trial.port != nil
            if wasRunning { stop(id) }
            try? FileManager.default.removeItem(at: data)
            update(id) { $0.database = false }
            if wasRunning { wake(id) }
        }
    }

    /// Wakes a sleeping (or stopped) trial: its program is started again from the files already there; nothing is
    /// installed again.
    /// With a command of the person's own (as GitTube lets a start command be changed), anything that is not busy
    /// can be started as a page; without one, only what is asleep or stopped is woken.
    func wake(_ id: String, command: String? = nil) {
        guard let trial = trials.first(where: { $0.id == id }), var plan = trial.plan, !trial.busy else { return }
        if let command {
            guard !command.trimmingCharacters(in: .whitespaces).isEmpty, trial.state != .working, plan.stack != "page" else { return }
            if let p = processes.removeValue(forKey: id) { Engine.stop(p) }
            plan.start = command; plan.kind = "server"
            update(id) { $0.plan?.start = command; $0.plan?.kind = "server"; $0.port = nil; $0.why = "Started with a command of your own: \(command)" }
        } else { guard plan.start != nil, trial.state == .asleep || trial.state == .stopped else { return } }
        plan.install = nil
        update(id) { $0.state = .working; $0.note = command.map { "Starting it with: \($0)" } ?? "Waking." }
        Task {
            do {
                let started = try Engine.startProgram(trial: folder(id), folder: project(trial), plan: plan, installOnly: false) { [weak self] text in
                    Task { @MainActor in self?.append(id, text) }
                }
                processes[id] = started.process
                await waitForServer(id, started)
            } catch { update(id) { $0.state = .failed; $0.note = error.localizedDescription } }
        }
    }

    /// The same repository again, installed and started on the Mac inside the seal; the browser-tab try is removed.
    func runOnMac(_ id: String) {
        guard let trial = trials.first(where: { $0.id == id }), !trial.address.isEmpty else { return }
        remove(id)
        start(trial.address, onMac: true)
    }

    /// A server is up when its own port answers, or when any port it opened answers (a program that ignores $PORT).
    private func waitForServer(_ id: String, _ started: Engine.Started) async {
        var startedAt: Date?
        for i in 0..<1800 {
            guard exists(id) else { Engine.stop(started.process); return }
            var port: Int? = Engine.answers(port: started.port) ? started.port : nil
            if port == nil && i % 3 == 2 { port = Engine.listening(started.process).map(\.port).first { Engine.answers(port: $0) } }
            if let port {
                let wide = Engine.listening(started.process).contains { $0.wide }
                update(id) {
                    $0.state = .running; $0.port = port
                    $0.note = $0.plan?.kind == "tab" ? "It runs in the browser tab: nothing was installed into it, and none of its code runs on this Mac. If it does not look right, run it on the Mac instead." : wide ? "While it runs, other devices on your network can reach it: it listens on every network address, and macOS has no way to stop a program doing that." : ""
                }
                watch(id: id, process: started.process)
                return
            }
            if !started.process.isRunning { break }
            // A start command that only builds or watches files never opens a page. Once it has been started for
            // two and a half minutes with nothing of it listening, it is stopped and left ready to be typed to.
            if i % 10 == 9 {
                if startedAt == nil, (trials.first { $0.id == id }?.output ?? "").contains("[starting]") { startedAt = Date() }
                if let startedAt, Date().timeIntervalSince(startedAt) > 150, Engine.listening(started.process).isEmpty {
                    Engine.stop(started.process)
                    processes[id] = nil
                    let last = lastLines(id)
                    update(id) { $0.state = .ready; $0.plan?.kind = "tool"; $0.note = "It was started, but opened no page in two and a half minutes: its start command may only build or watch files. It is ready to be typed to. It printed: \(last)" }
                    return
                }
            }
            // A program that finds its port taken may say so and carry on without ever opening a page.
            if i % 5 == 4, String((trials.first { $0.id == id }?.output ?? "").suffix(6000)).range(of: "address already in use|EADDRINUSE", options: [.regularExpression, .caseInsensitive]) != nil {
                Engine.stop(started.process)
                processes[id] = nil
                let last = lastLines(id)
                update(id) { $0.state = .failed; $0.note = "It insists on a port of its own, and something else on this Mac is already using that port (often another copy of the same repository). Stop the other one and try again. It printed: \(last)" }
                return
            }
            try? await Task.sleep(nanoseconds: 1_000_000_000)
        }
        let stillRunning = started.process.isRunning
        Engine.stop(started.process)
        processes[id] = nil
        let code: Int32? = stillRunning ? nil : started.process.terminationStatus
        let last = lastLines(id)
        update(id) {
            if code == 0 { $0.state = .ready; $0.note = "It ran and finished without opening a page, which is what a command-line tool does. Type a command to run it again. \(last)" }
            else if code != nil, String(($0.output).suffix(6000)).range(of: "address already in use|EADDRINUSE", options: [.regularExpression, .caseInsensitive]) != nil { $0.state = .failed; $0.note = "It insists on a port of its own, and something else on this Mac is already using that port (often another copy of the same repository). Stop the other one and try again. It printed: \(last)" }
            // A Go or Rust program that was built but stops without opening a page is a command-line tool that
            // wanted something (an argument, a folder to work in): it is there to be typed to, not a failure.
            else if code != nil, ["go", "rust"].contains($0.plan?.stack ?? ""), $0.output.contains("[starting]") { $0.state = .ready; $0.plan?.kind = "tool"; $0.plan?.hint = "./.coolimac-app --help"; $0.why = "A command-line tool. It is built, and you type to it."; $0.note = "It was built, and it stopped without opening a page. It may be a command-line tool, or it may need something first (a settings file, an argument). Type a command to use it. It printed: \(last)" }
            else if let code { $0.state = .failed; $0.note = "It stopped while installing or starting (exit code \(code)). The last thing it printed: \(last)" }
            else { $0.state = .failed; $0.note = "It did not open a page within thirty minutes." }
        }
    }

    /// Marks a running trial as stopped when its program ends by itself, and stops it if it uses more memory than one trial may.
    private func watch(id: String, process: Process) {
        Task {
            var lastUsed = Date()
            while processes[id] === process && process.isRunning {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                guard processes[id] === process else { return }
                // Sleeping, after compiler's sleeping pens: a program nobody has a connection to for a while is
                // stopped to free memory. Its files and what it installed are kept, so waking it is only starting it.
                if let port = trials.first(where: { $0.id == id })?.port, Engine.inUse(port: port) { lastUsed = Date() }
                else if Engine.sleepAfter > 0, Date().timeIntervalSince(lastUsed) > Engine.sleepAfter {
                    processes[id] = nil
                    Engine.stop(process)
                    update(id) { $0.state = .asleep; $0.port = nil; $0.note = "Asleep: nobody used it for \(Int((Engine.sleepAfter / 60).rounded())) minutes, so its program was stopped to free memory. Its files are kept. Wake it to use it again." }
                    return
                }
                let used = Engine.memoryMb(process)
                if used > Engine.memoryLimitMb {
                    processes[id] = nil
                    Engine.stop(process)
                    update(id) { $0.state = .stopped; $0.port = nil; $0.note = "It was stopped because it was using \(used) MB of memory, more than the \(Engine.memoryLimitMb) MB one trial may use." }
                    return
                }
            }
        }
        Task.detached {
            process.waitUntilExit()
            await MainActor.run {
                guard self.processes[id] === process else { return }
                self.processes[id] = nil
                self.update(id) { $0.state = .stopped; $0.port = nil; $0.note = "Its program stopped." }
            }
        }
    }

    /// Runs one command typed by the person, inside the trial's seal, in the project's folder.
    func type(_ command: String, to id: String) {
        guard let trial = trials.first(where: { $0.id == id }), let plan = trial.plan, !trial.busy, !command.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        append(id, "\n$ \(command)\n")
        do {
            let started = try Engine.runSealed(trial: folder(id), folder: project(trial), tools: plan.tools, command: command) { [weak self] text in
                Task { @MainActor in self?.append(id, text) }
            }
            processes[id] = started.process
            update(id) { $0.busy = true }
            // One run has limits, after compiler's single runs: a time it may take and the memory it may use.
            Task {
                let began = Date()
                while processes[id] === started.process && started.process.isRunning {
                    try? await Task.sleep(nanoseconds: 2_000_000_000)
                    guard processes[id] === started.process, started.process.isRunning else { return }
                    let used = Engine.memoryMb(started.process)
                    if Date().timeIntervalSince(began) > Engine.runSeconds { Engine.stop(started.process); append(id, "[stopped: it ran longer than \(Int(Engine.runSeconds / 60)) minutes, the most one command may take]\n"); return }
                    if used > Engine.memoryLimitMb { Engine.stop(started.process); append(id, "[stopped: it was using \(used) MB of memory, more than the \(Engine.memoryLimitMb) MB one command may use]\n"); return }
                }
            }
            Task.detached {
                started.process.waitUntilExit()
                await MainActor.run {
                    if self.processes[id] === started.process { self.processes[id] = nil }
                    self.update(id) { $0.busy = false }
                    let code = started.process.terminationStatus
                    if code != 0 { self.append(id, "[exit code \(code)]\n") }
                }
            }
        } catch { append(id, "\(error.localizedDescription)\n") }
    }

    /// Stops whatever is running for a trial: its program, or a command typed to it.
    func stop(_ id: String) {
        if let p = processes.removeValue(forKey: id) { Engine.stop(p) }
        update(id) { $0.busy = false; if $0.state == .running && $0.port != nil { $0.state = .stopped; $0.port = nil; $0.note = "Stopped." } }
    }

    /// Copies the repository's files, as downloaded and installed, to a folder the person chooses. Returns where it went.
    func keepCopy(of id: String, in destination: URL) throws -> URL {
        guard let trial = trials.first(where: { $0.id == id }) else { throw EngineError.message("That trial is gone.") }
        let name = trial.repo.split(separator: "/").last.map(String.init) ?? "repository"
        var target = destination.appendingPathComponent(name, isDirectory: true)
        var n = 2
        while FileManager.default.fileExists(atPath: target.path) { target = destination.appendingPathComponent("\(name) \(n)", isDirectory: true); n += 1 }
        try FileManager.default.copyItem(at: folder(id).appendingPathComponent("src"), to: target)
        return target
    }

    func remove(_ id: String) {
        if let p = processes.removeValue(forKey: id) { Engine.stop(p) }
        trials.removeAll { $0.id == id }
        if selected == id { selected = trials.first?.id }
        Engine.removeFolder(of: id)
    }

    /// Called when the app closes, so no program outlives it and nothing is left on disk.
    func stopEverything() {
        for (_, p) in processes { Engine.stop(p) }
        processes.removeAll()
        // The catalog should not go on saying something is running after the app has closed.
        for t in trials where t.state == .running || t.state == .working { update(t.id) { $0.state = .stopped } }
        for t in trials { Engine.removeFolder(of: t.id) }
        Egress.stop()
    }
}
