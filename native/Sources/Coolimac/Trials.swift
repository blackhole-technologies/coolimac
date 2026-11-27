// The list of repositories being tried, and what happens to each: fetch, choose, run, stop, remove.
import Foundation
import SwiftUI

enum TrialState: String {
    case working = "Working"
    case running = "Running"
    case stopped = "Ran and stopped"
    case failed = "Failed"
    case cannot = "Cannot run here"
}

struct Trial: Identifiable {
    let id: String
    var repo: String
    var directory: String
    var licence: String?
    var why: String = ""
    var state: TrialState = .working
    var note: String = "Reading the repository."
    var kind: RunKind?
    /// A page's folder, or a running program's port.
    var pageFolder: URL?
    var port: Int?
    var output: String = ""
}

@MainActor
final class TrialStore: ObservableObject {
    @Published var trials: [Trial] = []
    @Published var selected: String?
    private var processes: [String: Process] = [:]

    private func update(_ id: String, _ change: (inout Trial) -> Void) {
        guard let i = trials.firstIndex(where: { $0.id == id }) else { return }
        change(&trials[i])
    }

    func start(_ input: String) {
        guard let ref = RepoRef.parse(input) else { return }
        let id = UUID().uuidString.lowercased()
        trials.insert(Trial(id: id, repo: "\(ref.owner)/\(ref.repo)", directory: ref.directory), at: 0)
        selected = id
        Task { await run(id: id, ref: ref) }
    }

    private func run(id: String, ref: RepoRef) async {
        let folder = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true)
        do {
            let facts = try await Engine.facts(ref)
            update(id) { $0.licence = facts.licence; $0.note = "Downloading." }
            try await Engine.download(ref, branch: facts.branch, into: folder)
            guard trials.contains(where: { $0.id == id }) else { Engine.removeFolder(of: id); return }
            let project = ref.directory.isEmpty ? folder.appendingPathComponent("src") : folder.appendingPathComponent("src").appendingPathComponent(ref.directory)
            switch Engine.choosePlan(files: Engine.topFiles(of: project)) {
            case .cannot(let reason):
                update(id) { $0.state = .cannot; $0.note = reason }
                Engine.removeFolder(of: id)
            case .run(.page, let why):
                update(id) { $0.kind = .page; $0.why = why; $0.pageFolder = project; $0.state = .running; $0.note = "" }
            case .run(.node, let why):
                update(id) { $0.kind = .node; $0.why = why; $0.note = "Installing and starting, sealed by macOS." }
                try await runNode(id: id, trial: folder, project: project)
            }
        } catch {
            update(id) { $0.state = .failed; $0.note = error.localizedDescription }
        }
    }

    private func runNode(id: String, trial: URL, project: URL) async throws {
        let started = try Engine.startNode(trial: trial, folder: project) { [weak self] text in
            Task { @MainActor in self?.update(id) { $0.output = String(($0.output + text).suffix(60_000)) } }
        }
        processes[id] = started.process
        for _ in 0..<600 {
            guard trials.contains(where: { $0.id == id }) else { Engine.stop(started.process); return }
            if Engine.answers(port: started.port) {
                update(id) { $0.state = .running; $0.port = started.port; $0.note = "" }
                watch(id: id, process: started.process)
                return
            }
            if !started.process.isRunning { break }
            try? await Task.sleep(nanoseconds: 1_000_000_000)
        }
        let stillRunning = started.process.isRunning
        Engine.stop(started.process)
        processes[id] = nil
        let code = stillRunning ? nil : Optional(started.process.terminationStatus)
        update(id) {
            let last = $0.output.split(separator: "\n").suffix(3).joined(separator: " | ")
            if code == 0 { $0.state = .stopped; $0.note = "It ran and finished without opening a page, which is what a command-line tool does. \(last)" }
            else if let code { $0.state = .failed; $0.note = "It stopped while installing or starting (exit code \(code)). \(last)" }
            else { $0.state = .failed; $0.note = "It did not open a page within ten minutes." }
        }
    }

    /// Marks a running trial as stopped when its program ends by itself.
    private func watch(id: String, process: Process) {
        Task.detached {
            process.waitUntilExit()
            await MainActor.run {
                guard self.processes[id] === process else { return }
                self.processes[id] = nil
                self.update(id) { $0.state = .stopped; $0.port = nil; $0.note = "Its program stopped." }
            }
        }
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
        for t in trials { Engine.removeFolder(of: t.id) }
    }
}
