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
    /// The reading of its code said to stop; nothing more is run until the person says to go on.
    case held = "Stopped for you to decide"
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
    /// What the reading of its code found before it ran (Reader.swift).
    var reading: ReadingCard?
    /// The person has seen the reading and said to run it anyway.
    var readOK = false
    /// The ways of running it that were tried when it did not start, one line each.
    var attempts: [String] = []
    /// It failed and another way of running it is being worked out: it is not yet at its outcome.
    var repairing = false
    /// Said when it has asked, while running, for an internet name the reading of its code did not expect.
    var seenNote = ""
    /// It failed for want of an OpenAI or Anthropic key: it could use the person's Claude instead.
    var wantsClaude = false
    /// Its space, as built for its setup (src/setup.ts), in one plain sentence.
    var setupLine = ""
    /// Names it was refused because its setup did not name them; the person can allow them and run it again.
    var wantsNames: [String] = []
    /// The person has let it use their Claude (Bridge, Reader.swift).
    var usesClaude = false

    /// Whether it has been given a SQLite database of its own (a file in its folder).
    /// Which database it has been given: sqlite, postgres or mysql.
    var databaseKind: String?
    var database: Bool { databaseKind != nil }
    /// Said while a database is being started, and when one could not be.
    var databaseNote = ""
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
    /// The commit that was downloaded; nil when the download did not say.
    var version: String?
    /// A newer commit exists than the recorded one being run.
    var newer: String?
    /// A new scan was asked for, whatever the record says.
    var fresh = false
    /// Run it once, write down how it went, then delete its files.
    var runOnce = false
    var fromRecord = false
    var began = Date()
    var inTab: Bool { plan?.kind == "tab" }
    var isTool: Bool { plan?.kind == "tool" || (plan != nil && plan?.stack != "page" && state == .ready) }
    var hasFiles: Bool { plan != nil && state != .cannot }
}

@MainActor
final class TrialStore: ObservableObject {
    @Published var trials: [Trial] = []
    @Published var selected: String?
    private var processes: [String: Process] = [:]
    /// Trials whose run has been counted in the record already (waking one is not another run of it).
    private var counted: Set<String> = []
    /// The run records, shown in the list.
    @Published var records: [RunRecord] = Records.load()

    /// Folders left by a run of the app that did not close properly (a crash, a forced quit) are removed at start:
    /// nothing in the list refers to them any more.
    init() {
        // Nothing is running when the app starts, whatever the catalog was last told.
        var changed = false
        for i in catalog.indices where catalog[i].lastState == TrialState.running.rawValue || catalog[i].lastState == TrialState.working.rawValue { catalog[i].lastState = TrialState.stopped.rawValue; changed = true }
        if changed { Catalog.save(catalog) }
        // Done off to the side, so a large leftover does not hold up the window. New trials get new names.
        let left = (try? FileManager.default.contentsOfDirectory(atPath: Engine.trialsRoot.path)) ?? []
        Task.detached { for name in left { Engine.removeFolder(of: name) }; if !left.isEmpty { Databases.dropAll() }; Engine.emptyTrash() }
    }

    /// What the code being run from "Write code" has printed, and whether it is still running.
    @Published var codeOutput = ""
    @Published var codeBusy = false
    var codeProcess: Process?
    /// The container of code being run in Docker, so it can be stopped.
    var codeContainer: String?

    /// Every repository that has been tried, kept between runs of the app (GitTube's catalog).
    @Published var catalog: [CatalogEntry] = Catalog.load()

    private func update(_ id: String, _ change: (inout Trial) -> Void) {
        guard let i = trials.firstIndex(where: { $0.id == id }) else { return }
        let before = (trials[i].state, trials[i].videos.count, trials[i].why)
        change(&trials[i])
        // A failure the program's own output explains in its own terms gets a plain reason in front.
        if before.0 != .failed, trials[i].state == .failed, let reason = TrialStore.plainReason(String(trials[i].output.suffix(12000))), !trials[i].note.hasPrefix(reason) { trials[i].note = "\(reason) What it printed: \(trials[i].note)" }
        if before != (trials[i].state, trials[i].videos.count, trials[i].why) { remember(trials[i]) }
        // A try that has ended one way or the other goes into the run record.
        if before.0 == .working, [.running, .ready, .failed, .cannot].contains(trials[i].state) { recordOutcome(trials[i]) }
    }

    /// Writes how a try ended into the run record: what its page answered, the end of its output, how long it took.
    /// A try that was to run once is removed afterwards; the record stays.
    private func recordOutcome(_ t: Trial) {
        guard t.version != nil else { if t.runOnce { Task { try? await Task.sleep(nanoseconds: 300_000_000); remove(t.id) } }; return }
        let counts = !counted.contains(t.id)
        counted.insert(t.id)
        Task {
            var page: RunPage?
            let title: (String) -> String? = { html in html.range(of: "<title>[^<]*</title>", options: [.regularExpression, .caseInsensitive]).map { String(html[$0].dropFirst(7).dropLast(8)).trimmingCharacters(in: .whitespacesAndNewlines) } }
            if t.state == .running, let port = t.port, let url = URL(string: "http://\(Engine.pageHost(port: port) ?? "127.0.0.1"):\(port)/") {
                var request = URLRequest(url: url, timeoutInterval: 8)
                request.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "accept")
                if let (data, response) = try? await URLSession.shared.data(for: request), let http = response as? HTTPURLResponse { page = RunPage(status: http.statusCode, title: title(String(decoding: data, as: UTF8.self))) }
            } else if t.state == .running, let folder = t.pageFolder, let html = try? String(contentsOf: folder.appendingPathComponent("index.html"), encoding: .utf8) { page = RunPage(status: 0, title: title(html)) }
            // The trial as it is now: its plan and note may have been set in the same step as its state.
            let now = trials.first { $0.id == t.id } ?? t
            Records.outcome(now.state == .working ? t : now, log: now.output, page: page, seconds: Int(Date().timeIntervalSince(t.began)), counts: counts)
            records = Records.load()
            if t.runOnce, exists(t.id) { remove(t.id) }
        }
    }

    /// A file changed here to alter how a repository runs is kept in its record, and put back on the next run.
    func recordEdit(_ id: String, _ path: String, _ content: String) {
        guard let trial = trials.first(where: { $0.id == id }) else { return }
        Records.change(trial) { v in v.edits = v.edits.filter { $0.path != path } + [RunEdit(path: path, content: content)] }
        records = Records.load()
    }

    /// The newest version, from a new scan, whatever the record says; the try of the recorded version is removed.
    func scanNew(_ id: String) {
        guard let trial = trials.first(where: { $0.id == id }), !trial.address.isEmpty else { return }
        remove(id)
        start(trial.address, onMac: trial.onMac, fresh: true)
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
    func start(_ input: String, onMac: Bool = false, fresh: Bool = false, runOnce: Bool = false) {
        guard let ref = RepoRef.parse(input) else { return }
        let id = UUID().uuidString.lowercased()
        var trial = Trial(id: id, repo: "\(ref.owner)/\(ref.repo)", directory: ref.directory)
        trial.address = input
        trial.onMac = onMac
        trial.fresh = fresh
        trial.runOnce = runOnce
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
        // An address that points at one commit (…/tree/<commit>) asks for that version and no other.
        let pinned = facts.branch.range(of: "^[0-9a-f]{40}$", options: .regularExpression) != nil ? facts.branch : nil
        var version = try await Engine.download(ref, branch: facts.branch, commit: pinned, into: folder(id))
        guard var trial = trials.first(where: { $0.id == id }) else { Engine.removeFolder(of: id); return }
        // The run record. The same version that worked before is run the way the record says. When the repository
        // has changed since, the version that worked is fetched and run instead, and the trial says a newer one
        // exists; a new scan (asked for with `fresh`) is what makes a record for the newer version.
        var recorded: RunVersion?
        if !trial.fresh {
            let same = Records.version(trial.repo, trial.directory, version)
            recorded = same?.worked == true ? same : pinned != nil ? nil : Records.working(trial.repo, trial.directory)
            if let r = recorded, r.version != version {
                try? FileManager.default.removeItem(at: folder(id).appendingPathComponent("src"))
                let newer = version
                version = try await Engine.download(ref, branch: facts.branch, commit: r.version, into: folder(id))
                update(id) { $0.newer = newer }
                guard exists(id) else { Engine.removeFolder(of: id); return }
            }
        }
        update(id) { $0.version = version; $0.fromRecord = recorded != nil }
        trial = trials.first { $0.id == id } ?? trial
        let dir = project(trial)
        if let r = recorded {
            // What was changed to make it run is put back: the files changed here, and its database.
            for e in r.edits { try? ProjectFiles.write(dir, e.path, e.content) }
            if r.database {
                let data = folder(id).appendingPathComponent("data", isDirectory: true)
                try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
                let kind = r.databaseKind ?? "sqlite"
                if kind == "sqlite" {
                    if !FileManager.default.fileExists(atPath: data.appendingPathComponent("app.db").path) { FileManager.default.createFile(atPath: data.appendingPathComponent("app.db").path, contents: nil) }
                    update(id) { $0.databaseKind = "sqlite" }
                } else {
                    // A Postgres or MySQL is started again in Docker; it starts empty, with the repository's seed.
                    update(id) { $0.note = "Starting its \(Databases.names[kind] ?? kind) database in Docker, as its record says." }
                    let root = folder(id)
                    let seed = try? String(contentsOf: dir.appendingPathComponent("db/seed.sql"), encoding: .utf8)
                    let served: ServedDatabase? = await Task.detached {
                        guard let s = try? Databases.start(id: id, kind: kind), (try? JSONEncoder().encode(s).write(to: Databases.file(root), options: .atomic)) != nil else { return nil }
                        if let seed { _ = Databases.query(s, seed) }
                        return s
                    }.value
                    if served != nil { update(id) { $0.databaseKind = kind } } else { append(id, "[its record says it had a \(Databases.names[kind] ?? kind) database, which could not be started: Docker is not running]\n") }
                }
            }
        }
        let detection: Detection
        if let r = recorded, var known = r.plan {
            if let own = r.startWith { known.start = own; known.kind = "server" }
            known.why = "Run the way its record says this version (\(String((version ?? r.version).prefix(7)))) ran on \(Records.day(r.at)). " + known.why.replacingOccurrences(of: "^Run the way its record says[^.]*\\. ", with: "", options: .regularExpression)
            detection = .plan(known)
        } else { detection = Detect.detect(dir, installed: Engine.installed, tab: !trial.onMac) }
        // Videos its README points to, looked up while it is being set up.
        // (With a stand-in for GitHub, in the tests and proofs, YouTube is not asked.)
        let standIn = ProcessInfo.processInfo.environment["COOLIMAC_GITHUB_API"] != nil
        Task { let videos = await Catalog.findVideos(dir, owner: standIn ? nil : ref.owner, name: standIn ? nil : ref.repo, description: facts.description); if !videos.isEmpty { update(id) { $0.videos = videos } } }
        switch detection {
        case .cannot(let reason):
            update(id) { $0.state = .cannot; $0.note = reason }
            Engine.removeFolder(of: id)
        case .plan(let detected):
            // npm's install is swapped for pnpm's where pnpm is on this Mac, as the web app does (Guard, Reader.swift).
            let plan = await Guard.withPnpm(detected)
            guard exists(id) else { return }
            update(id) { $0.plan = plan; $0.why = plan.why }
            // Its code is read before any of it runs (Reader.swift). A reading that says stop holds it for the person.
            guard await readBeforeRunning(id, dir, covers: "own", description: facts.description) else { return }
            if plan.kind == "page" && plan.install == nil { showPage(id, dir, plan); return }
            try await startRepairing(id, dir, plan, description: facts.description)
        }
    }

    /// Reads a trial's code and shows the card. False when the reading stopped it, or the trial is gone: nothing more is run then.
    private func readBeforeRunning(_ id: String, _ dir: URL, covers: String, description: String?) async -> Bool {
        guard let trial = trials.first(where: { $0.id == id }) else { return false }
        update(id) { $0.note = covers == "own" ? "Reading its code before anything is installed." : "Reading everything that was installed, before it is started." }
        let result = await Reader.read(trial: folder(id), project: dir, covers: covers, repo: trial.repo, description: description)
        guard exists(id) else { return false }
        guard let card = result.card else {
            update(id) { $0.note = "Its code could not be read before running (\(result.problem ?? "no reason was given")). It runs inside the seal all the same." }
            return true
        }
        update(id) { $0.reading = card }
        if card.stopped && !trial.readOK {
            update(id) { $0.state = .held; $0.note = "Stopped before \(covers == "own" ? "anything was installed or run" : "it was started"), for you to decide. \(card.reasons.first ?? "The reading of its code said to stop.")" }
            return false
        }
        return true
    }

    /// Starts a trial and, where it fails for a reason another way of running it could cure, has one worked out and
    /// tries it: three attempts in all. The cause is named, and the changed way is proposed by an AI and checked,
    /// by the web app's own code (src/repair.ts), asked through `Guard`.
    private func startRepairing(_ id: String, _ dir: URL, _ first: RunPlan, description: String?) async throws {
        var plan = first
        var tried: [[String: Any]] = []
        var install = true
        for n in 1...3 {
            var attempt = plan
            if !install { attempt.install = nil }
            let since = Date().timeIntervalSince1970
            try await installReadStart(id, dir, attempt, description: description)
            guard let now = trials.first(where: { $0.id == id }) else { return }
            let how = "Started with \(plan.start ?? "(nothing)")"
            // A program that was to serve a page and stopped without one is left "ready to type to". Where what it
            // printed says what it wanted (a settings file, an argument, a file that is not there), another way of
            // starting it is worked out too, as in the web app; if none is found it stays as it was, ready.
            var soft: Trial?
            if now.state == .ready, plan.kind == "server", n < 3 {
                let printed = String(now.output.suffix(16_000))
                let since = printed.range(of: "[starting]", options: .backwards).map { String(printed[$0.lowerBound...]) } ?? printed
                update(id) { $0.repairing = true }
                let peek = await Guard.repair(repo: now.repo, plan: plan, log: since, ended: now.note, tried: tried, project: dir)
                update(id) { $0.repairing = false }
                if let peek, peek.id == "needs-argument" || peek.id == "nothing-to-run", let change = peek.change {
                    soft = now
                    update(id) { $0.attempts.append("\(n). \(how): \(now.note.prefix(220)) \(peek.cause) Next: \(change.reason)") }
                    tried.append(["install": plan.install.map { $0 as Any } ?? NSNull(), "start": plan.start.map { $0 as Any } ?? NSNull(), "kind": plan.kind, "ended": String(now.note.prefix(200))])
                    install = change.install != nil
                    if let i = change.install { plan.install = i }
                    if let s = change.start { plan.start = s }
                    if let k = change.kind { plan.kind = k }
                    plan.tools = change.tools
                    update(id) { $0.state = .working; $0.port = nil; $0.note = "Attempt \(n + 1) of 3: \(change.reason)" }
                    continue
                }
            }
            _ = soft
            guard now.state == .failed else {
                if n > 1 { update(id) { $0.attempts.append("\(n). \(how): it worked."); $0.plan = plan; $0.why = "\(first.why) It did not run the first way; attempt \(n) worked." } }
                return
            }
            // A name it was refused because its setup did not name it: the person is asked, not the AI. A changed way of
            // running it would be refused the same name.
            let refused = Egress.asked(folder(id).realPath.path).filter { ($0["reason"] as? String) == Egress.held && ($0["t"] as? Double ?? 0) >= since }.compactMap { $0["host"] as? String }
            let names = refused.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
            if !names.isEmpty {
                let shown = names.prefix(6).joined(separator: ", ")
                update(id) {
                    $0.wantsNames = Array(names.prefix(20))
                    $0.attempts.append("\(n). \(how): \(now.note.prefix(220)) It was refused \(shown), which its setup does not name.")
                    $0.note = "It did not run: it tried to reach \(shown)\(names.count > 6 ? " and \(names.count - 6) more" : ""), which its setup does not name, and was refused. If you allow \(names.count == 1 ? "it" : "them"), it is run again with \(names.count == 1 ? "that name" : "those names") let through."
                }
                return
            }
            // A try that was to run once has its record written and its files deleted on any outcome: nothing is left to repair.
            if now.runOnce { return }
            let ended = now.note
            update(id) { $0.repairing = true; $0.note = "\(ended) Working out another way to run it." }
            // Only what this attempt's last step printed names the cause, as in the web app: what an install printed
            // before a program started (warnings, a time-out it recovered from) is another matter. Before this, the whole
            // output was given; a likely reason, not shown, why Doodle3D-Transform's missing babel-core was not added.
            let printed = String(now.output.suffix(48_000))
            let mark = [printed.range(of: "[starting]", options: .backwards), printed.range(of: "[installing]", options: .backwards)].compactMap { $0 }.max { $0.lowerBound < $1.lowerBound }
            let lastStep = String((mark.map { String(printed[$0.lowerBound...]) } ?? printed).suffix(16_000))
            let answer = await Guard.repair(repo: now.repo, plan: plan, log: lastStep, ended: ended, tried: tried, project: dir)
            guard exists(id) else { return }
            if answer?.id == "needs-key", ended.range(of: "OPENAI|ANTHROPIC|CLAUDE|LLM|AI_API", options: [.regularExpression, .caseInsensitive]) != nil || (answer?.cause.range(of: "OPENAI|ANTHROPIC|CLAUDE|LLM|AI_API", options: [.regularExpression, .caseInsensitive]) != nil && answer?.id == "needs-key"), !now.usesClaude { update(id) { $0.wantsClaude = true } }
            update(id) { $0.repairing = false; $0.note = ended; $0.attempts.append("\(n). \(how): \(ended.prefix(220))\(answer.map { " \($0.cause)" } ?? "")") }
            guard n < 3, let change = answer?.change else {
                if let none = answer?.none { update(id) { $0.note = "\($0.note) No other way to run it was found (\(none))." } }
                return
            }
            tried.append(["install": plan.install.map { $0 as Any } ?? NSNull(), "start": plan.start.map { $0 as Any } ?? NSNull(), "kind": plan.kind, "ended": String(ended.prefix(200))])
            install = change.install != nil
            if let i = change.install { plan.install = i }
            if let s = change.start { plan.start = s }
            if let k = change.kind { plan.kind = k }
            plan.tools = change.tools
            update(id) { $0.state = .working; $0.port = nil; $0.note = "Attempt \(n + 1) of 3: \(change.reason)"; $0.attempts[$0.attempts.count - 1] += " Next: \(change.reason)" }
        }
    }

    /// Builds a trial's space for its setup: its door lets through only the names its setup names (Egress.build).
    /// Built again whenever the reading changes, so it follows what has been read.
    private func buildSpace(_ id: String, _ dir: URL, _ plan: RunPlan) async {
        guard let t = trials.first(where: { $0.id == id }) else { return }
        guard let s = await Guard.setup(plan, project: dir, hosts: t.reading?.hosts ?? [], granted: Granted.of(t.repo)) else {
            update(id) { $0.setupLine = "Its setup could not be read, so its space is the usual one: names it reaches are only watched." }
            return
        }
        Egress.build(folder(id).realPath.path, names: s.names)
        update(id) { $0.setupLine = s.line }
    }

    /// Installs where there is something to install, reads what was installed, and only then starts it.
    private func installReadStart(_ id: String, _ dir: URL, _ given: RunPlan, description: String?) async throws {
        var plan = given
        await buildSpace(id, dir, plan)
        // A server and a project run in the browser tab are both something that answers on a port; the second
        // is the app's own small server handing the repository's files to the page.
        let serves = plan.kind == "server" || plan.kind == "tab"
        let output: (String) -> Void = { [weak self] text in Task { @MainActor in self?.append(id, text) } }
        // Its packages are fetched with their install scripts held back, where its package tool can do that, and read;
        // only then do those scripts run (the web app's own rule for which tools can: src/guard.ts, prefetch).
        if let install = plan.install, let pre = await Guard.prefetch(plan, project: dir) {
            guard exists(id) else { return }
            update(id) { $0.note = "Fetching its packages. Their install scripts are held back until they have been read." }
            var fetching = plan
            fetching.install = pre.fetch
            fetching.start = nil
            let fetch = try Engine.startProgram(trial: folder(id), folder: dir, plan: fetching, installOnly: true, onOutput: output)
            processes[id] = fetch.process
            for _ in 0..<3600 {
                guard exists(id) else { Engine.stop(fetch.process); return }
                if !fetch.process.isRunning { break }
                try? await Task.sleep(nanoseconds: 500_000_000)
            }
            let fetched = !fetch.process.isRunning && fetch.process.terminationStatus == 0
            Engine.stop(fetch.process)
            processes[id] = nil
            guard exists(id) else { return }
            // If the fetch did not work the ordinary install is still tried, and what it installs is read before it is started.
            if fetched {
                guard await readBeforeRunning(id, dir, covers: "installed", description: description) else { return }
                await buildSpace(id, dir, plan)
                if let finish = pre.finish { plan.install = "\(finish) && \(install)" }
            }
        }
        if serves, plan.install != nil {
            update(id) { $0.note = "Installing, sealed by macOS." }
            let installing = try Engine.startProgram(trial: folder(id), folder: dir, plan: plan, installOnly: true, onOutput: output)
            processes[id] = installing.process
            for _ in 0..<3600 {
                guard exists(id) else { Engine.stop(installing.process); return }
                if !installing.process.isRunning { break }
                try? await Task.sleep(nanoseconds: 500_000_000)
            }
            let timedOut = installing.process.isRunning
            Engine.stop(installing.process)
            processes[id] = nil
            guard exists(id) else { return }
            if timedOut { update(id) { $0.state = .failed; $0.note = "Installing took more than thirty minutes and was stopped." }; return }
            let code = installing.process.terminationStatus
            guard code == 0 else { let last = lastLines(id); update(id) { $0.state = .failed; $0.note = "Installing failed (exit code \(code)). The last thing it printed: \(last)" }; return }
            guard await readBeforeRunning(id, dir, covers: "installed", description: description) else { return }
            await buildSpace(id, dir, plan)
            var starting = plan
            starting.install = nil
            update(id) { $0.note = "Starting, sealed by macOS." }
            Egress.phase(folder(id).realPath.path, running: true)
            let started = try Engine.startProgram(trial: folder(id), folder: dir, plan: starting, installOnly: false, onOutput: output)
            processes[id] = started.process
            await waitForServer(id, started)
            watchConnections(id)
            return
        }
        update(id) { $0.note = plan.kind == "tab" ? "Preparing it for the browser tab. Nothing is installed into it." : serves ? "Starting, sealed by macOS." : "Installing, sealed by macOS." }
        Egress.phase(folder(id).realPath.path, running: serves)
        let started = try Engine.startProgram(trial: folder(id), folder: dir, plan: plan, installOnly: !serves, onOutput: output)
        processes[id] = started.process
        if serves { await waitForServer(id, started); watchConnections(id); return }
        await waitForInstall(id, started, dir, plan)
        // A tool that was installed is read before the person types anything to it.
        if trials.first(where: { $0.id == id })?.state == .ready { _ = await readBeforeRunning(id, dir, covers: "installed", description: description) }
    }

    /// A little after a program is up, and again later, where it has connected is set against where the reading of
    /// its code said it would (the web app's own judging, asked through Guard). What was not expected is said on the trial.
    private func watchConnections(_ id: String) {
        guard trials.first(where: { $0.id == id })?.state == .running else { return }
        let key = folder(id).realPath.path
        let first = Double(ProcessInfo.processInfo.environment["COOLIMAC_WATCH_SECONDS"] ?? "") ?? 20
        Task {
            for wait in [first, 100, 480] {
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
                guard let t = trials.first(where: { $0.id == id }), t.state == .running else { return }
                if let line = await Guard.seen(Egress.asked(key), read: t.reading?.hosts ?? []) { update(id) { $0.seenNote = line } }
            }
        }
    }

    /// Lets a repository use the person's Claude in place of its own AI key, and starts it again that way: it is
    /// given a bridge of its own, reachable only by it. It still runs inside the seal.
    func useClaude(_ id: String) {
        guard let trial = trials.first(where: { $0.id == id }), trial.state != .held, trial.state != .working, let plan = trial.plan else { return }
        if let p = processes[id] { Engine.stop(p); processes[id] = nil }
        guard Bridge.start(folder(id)) != nil else { update(id) { $0.note = "Your Claude could not be lent to it: the bridge did not start (it needs Node on this Mac)." }; return }
        update(id) { $0.usesClaude = true; $0.wantsClaude = false; $0.state = .working; $0.port = nil; $0.note = "Starting it again, using your Claude in place of its own AI key." }
        let dir = project(trial)
        Task {
            do { try await startRepairing(id, dir, plan, description: nil) }
            catch { update(id) { $0.state = .failed; $0.note = error.localizedDescription } }
        }
    }

    /// Allows the names a repository was refused because its setup did not name them, keeps them for that repository,
    /// and runs it again with them let through. It still runs inside the seal.
    func allowNames(_ id: String) {
        guard let trial = trials.first(where: { $0.id == id }), trial.state != .held, trial.state != .working, !trial.wantsNames.isEmpty, let plan = trial.plan else { return }
        if let p = processes[id] { Engine.stop(p); processes[id] = nil }
        Granted.add(trial.repo, trial.wantsNames)
        let names = trial.wantsNames.joined(separator: ", ")
        update(id) { $0.wantsNames = []; $0.state = .working; $0.port = nil; $0.note = "Starting it again, with \(names) let through, as you said." }
        let dir = project(trial)
        Task {
            do { try await startRepairing(id, dir, plan, description: nil) }
            catch { update(id) { $0.state = .failed; $0.note = error.localizedDescription } }
        }
    }

    /// Goes on with a trial the reading of its code had stopped: the person has seen why and said to run it. It still runs inside the seal.
    func goOn(_ id: String) {
        guard let trial = trials.first(where: { $0.id == id }), trial.state == .held, let plan = trial.plan else { return }
        update(id) { $0.readOK = true; $0.state = .working; $0.note = "Going on, as you said. It still runs inside the seal." }
        let dir = project(trial)
        Task {
            do { if plan.kind == "page" && plan.install == nil { showPage(id, dir, plan) } else { try await startRepairing(id, dir, plan, description: nil) } }
            catch { update(id) { $0.state = .failed; $0.note = error.localizedDescription } }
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
        guard trial.state != .held else { return }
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

    func trialFolder(_ id: String) -> URL? { exists(id) ? folder(id) : nil }

    /// Gives a tried repository a database of its own, or takes it away (`kind` nil). SQLite is a file in its
    /// folder. Postgres and MySQL each run in Docker beside it. Either way its program is told through DATABASE_URL
    /// (and the usual names for that kind) from its next start, a `db/seed.sql` in the repository is run into it
    /// once, and a running program is started again so that it sees the change. Taking it away deletes what is in it.
    func setDatabase(_ id: String, _ kind: String?) {
        guard let trial = trials.first(where: { $0.id == id }), let plan = trial.plan, plan.stack != "page", trial.state != .working, trial.state != .held, !trial.busy, trial.databaseKind != kind else { return }
        let root = folder(id)
        let data = root.appendingPathComponent("data", isDirectory: true)
        let seed = try? String(contentsOf: project(trial).appendingPathComponent("db/seed.sql"), encoding: .utf8)
        let wasRunning = trial.state == .running && trial.port != nil
        if wasRunning { stop(id) }
        update(id) { $0.busy = true; $0.databaseNote = kind == nil ? "Taking the database away." : kind == "sqlite" ? "" : "Starting \(Databases.names[kind!] ?? kind!) in Docker. The first time, Docker downloads the database itself, which can take a few minutes." }
        Task {
            // Docker is slow to answer, so this is done off to the side of the window.
            let problem: String? = await Task.detached {
                // Whatever it had is taken away first.
                Databases.drop(root)
                try? FileManager.default.removeItem(at: data)
                guard let kind else { return nil }
                try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
                if kind == "sqlite" { FileManager.default.createFile(atPath: data.appendingPathComponent("app.db").path, contents: nil); return nil }
                do {
                    let served = try Databases.start(id: id, kind: kind)
                    try JSONEncoder().encode(served).write(to: Databases.file(root), options: .atomic)
                    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: Databases.file(root).path)
                    if let seed, Databases.query(served, seed).code != 0 { return "The database is there, but its db/seed.sql could not be run into it." }
                    return nil
                } catch { try? FileManager.default.removeItem(at: data); return "\u{0}" + error.localizedDescription }
            }.value
            guard exists(id) else { Databases.drop(root); return }
            let failed = problem?.hasPrefix("\u{0}") == true
            update(id) { $0.busy = false; $0.databaseKind = failed ? nil : kind; $0.databaseNote = problem.map { $0.replacingOccurrences(of: "\u{0}", with: "") } ?? "" }
            if let now = trials.first(where: { $0.id == id }) { Records.change(now) { $0.database = now.databaseKind != nil; $0.databaseKind = now.databaseKind } }
            if kind == "sqlite", seed != nil { type("sqlite3 \"$SQLITE_PATH\" < db/seed.sql", to: id) }
            if wasRunning { while trials.first(where: { $0.id == id })?.busy == true { try? await Task.sleep(nanoseconds: 300_000_000) }; wake(id) }
        }
    }

    /// Wakes a sleeping (or stopped) trial: its program is started again from the files already there; nothing is
    /// installed again.
    /// With a command of the person's own (as GitTube lets a start command be changed), anything that is not busy
    /// can be started as a page; without one, only what is asleep or stopped is woken.
    func wake(_ id: String, command: String? = nil) {
        guard let trial = trials.first(where: { $0.id == id }), var plan = trial.plan, !trial.busy, trial.state != .held else { return }
        if let command {
            guard !command.trimmingCharacters(in: .whitespaces).isEmpty, trial.state != .working, plan.stack != "page" else { return }
            if let p = processes.removeValue(forKey: id) { Engine.stop(p) }
            plan.start = Detect.keptPrefix(trial.plan?.start ?? trial.plan?.install) + command; plan.kind = "server"
            update(id) { $0.plan?.start = plan.start; $0.plan?.kind = "server"; $0.port = nil; $0.why = "Started with a command of your own: \(command)" }
            Records.change(trial) { $0.startWith = command }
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
    /// What a development server prints when its build of the page has failed, and when it has worked.
    private static let buildFailedPattern = "webpack: Failed to compile\\.|(^|\\n)Failed to compile\\.\\s*(\\n|$)"
    private static let buildWorkedPattern = "webpack: Compiled successfully|Compiled successfully|compiled successfully|ready in \\d+|Local:\\s+http"
    /// Waits for a started development server's own verdict on its build: the reason when it failed, nil when it
    /// worked or said nothing in time (half a minute; seven minutes for webpack's old server, which says it is
    /// serving long before its first build ends).
    private func buildFailed(_ id: String) async -> String? {
        let began = Date()
        while true {
            guard let t = trials.first(where: { $0.id == id }) else { return nil }
            let since = t.output.range(of: "[starting]", options: .backwards).map { String(t.output[$0.lowerBound...]) } ?? t.output
            if since.range(of: TrialStore.buildFailedPattern, options: .regularExpression) != nil {
                let lines = since.replacingOccurrences(of: "\u{1b}\\[[0-9;]*m", with: "", options: .regularExpression).split(separator: "\n").filter { $0.range(of: "ERROR in|Module (build failed|not found)|Cannot find|Error:", options: .regularExpression) != nil }.prefix(3).joined(separator: " | ")
                return "It started, but its own build of the page failed, so the page would be empty. \(lines)"
            }
            let limit: TimeInterval = since.contains("webpack output is served from") ? 420 : 30
            if since.range(of: TrialStore.buildWorkedPattern, options: .regularExpression) != nil || Date().timeIntervalSince(began) > limit { return nil }
            try? await Task.sleep(nanoseconds: 1_000_000_000)
        }
    }

    private func waitForServer(_ id: String, _ started: Engine.Started) async {
        var startedAt: Date?
        for i in 0..<1800 {
            guard exists(id) else { Engine.stop(started.process); return }
            var port: Int? = Engine.answers(port: started.port) ? started.port : nil
            if port == nil && i % 3 == 2 { port = Engine.listening(started.process).map(\.port).first { Engine.answers(port: $0) } }
            if let port {
                // A development server answers on its port even when its own build of the page has failed, and
                // then shows an empty page (Doodle3D-Transform: "webpack: Failed to compile"). Its own verdict is
                // waited for; a failed build is a failure, so that it is repaired or said plainly, and never
                // recorded as a way that works. (The same as the web app's guard.)
                if trials.first(where: { $0.id == id })?.plan?.kind == "server", let failed = await buildFailed(id) {
                    Engine.stop(started.process)
                    processes[id] = nil
                    update(id) { $0.state = .failed; $0.port = nil; $0.note = failed }
                    return
                }
                guard exists(id) else { Engine.stop(started.process); return }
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
        guard let trial = trials.first(where: { $0.id == id }), let plan = trial.plan, !trial.busy, trial.state != .held, !command.trimmingCharacters(in: .whitespaces).isEmpty else { return }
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
        // Its database container, if it has one, goes with it.
        let root = folder(id)
        if let served = Databases.served(root) { Task.detached { _ = Databases.docker(["rm", "-f", "-v", served.container]) } }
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
        if trials.contains(where: { $0.databaseKind == "postgres" || $0.databaseKind == "mysql" }) { Databases.dropAll() }
        for t in trials { Engine.removeFolder(of: t.id) }
        Egress.stop()
    }
}

/// The names a person has allowed for each repository after it was refused them, kept beside the app's other records.
enum Granted {
    private static var file: URL { Engine.trialsRoot.deletingLastPathComponent().appendingPathComponent("granted.json") }
    private static func all() -> [String: [String]] { (try? JSONDecoder().decode([String: [String]].self, from: Data(contentsOf: file))) ?? [:] }
    static func of(_ repo: String) -> [String] { all()[repo.lowercased()] ?? [] }
    /// Adds names for a repository: each must be a host name, at most twenty in all.
    static func add(_ repo: String, _ names: [String]) {
        var list = all()
        let ok = names.map { $0.lowercased() }.filter { $0.range(of: "^[a-z0-9.-]+\\.[a-z]{2,}$", options: .regularExpression) != nil && $0.count <= 253 }
        var mine = list[repo.lowercased()] ?? []
        for n in ok where !mine.contains(n) { mine.append(n) }
        list[repo.lowercased()] = Array(mine.prefix(20))
        if let data = try? JSONEncoder().encode(list) { try? data.write(to: file, options: .atomic) }
    }
}
