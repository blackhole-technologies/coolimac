// The run record: what is known about how to run each repository, kept when the repository's files are deleted.
//
// The owner, 28 November 2026: "a record is kept of what works and what doesnt. we MAKE the repos work ... we are
// gathering log data of how to run repos. we should have a way of being able to run a repo once, log the data,
// delete the repo. retain the data. when it is needed again uploaded and repo and run it again. if it has changed
// use the previous version. if the version is newer a new scan takes place in order to create the snashop."
//
// One record per repository (and folder inside it), holding one entry per version (commit) that was run: how it was
// run, what was changed to make it run (a start command of the person's own, files changed here, a database), how it
// ended, what its page answered, and the end of what it printed. (The same as the web app's `src/records.ts`.)
import Foundation
import SwiftUI

struct RunEdit: Codable { var path: String; var content: String }
/// What its page answered when it ran. A status of 0 means the page was shown from its folder, not asked for over HTTP.
struct RunPage: Codable { var status: Int; var title: String? }
struct RunVersion: Codable, Identifiable {
    var id: String { version }
    /// The commit that was run.
    var version: String
    var at: Date
    /// How it ended, in the words the list shows.
    var outcome: String
    /// Whether that is a way of running it that works: it opened its page, or is ready to be typed to.
    var worked: Bool
    /// How it was run. Nil when no way was found.
    var plan: RunPlan?
    var startWith: String?
    var database: Bool
    /// Which kind: sqlite, postgres or mysql. Nil in records made before the kinds were offered (those are SQLite).
    var databaseKind: String? = nil
    var edits: [RunEdit]
    var note: String?
    var page: RunPage?
    /// The end of what it printed.
    var log: String
    var seconds: Int?
    /// How many times this version has been run.
    var runs: Int
}
struct RunRecord: Codable, Identifiable {
    var id: String { "\(repo)\n\(directory)" }
    var repo: String
    var directory: String
    var branch: String
    var versions: [RunVersion]
}

enum Records {
    static var file: URL { Engine.trialsRoot.deletingLastPathComponent().appendingPathComponent("records.json") }
    static func load() -> [RunRecord] {
        let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
        return (try? Data(contentsOf: file)).flatMap { try? decoder.decode([RunRecord].self, from: $0) } ?? []
    }
    private static func save(_ all: [RunRecord]) {
        let encoder = JSONEncoder(); encoder.dateEncodingStrategy = .iso8601; encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? encoder.encode(all) { try? data.write(to: file, options: .atomic) }
    }
    static func of(_ repo: String, _ directory: String) -> RunRecord? { load().first { $0.repo == repo && $0.directory == directory } }
    /// The entry for one version, or nil.
    static func version(_ repo: String, _ directory: String, _ version: String?) -> RunVersion? {
        guard let version else { return nil }
        return of(repo, directory)?.versions.first { $0.version == version }
    }
    /// The newest version on record that worked, or nil.
    static func working(_ repo: String, _ directory: String) -> RunVersion? {
        of(repo, directory)?.versions.sorted { $0.at > $1.at }.first { $0.worked }
    }

    /// Changes the entry for a trial's version, making the record and the entry when they are not there yet.
    /// Nothing is recorded when the version could not be read from the download.
    static func change(_ t: Trial, _ with: (inout RunVersion) -> Void) {
        guard let version = t.version else { return }
        var all = load()
        var i = all.firstIndex { $0.repo == t.repo && $0.directory == t.directory }
        if i == nil { all.append(RunRecord(repo: t.repo, directory: t.directory, branch: t.branch, versions: [])); i = all.count - 1 }
        var j = all[i!].versions.firstIndex { $0.version == version }
        if j == nil { all[i!].versions.append(RunVersion(version: version, at: Date(), outcome: t.state.rawValue, worked: false, plan: nil, startWith: nil, database: false, edits: [], note: nil, page: nil, log: "", seconds: nil, runs: 0)); j = all[i!].versions.count - 1 }
        with(&all[i!].versions[j!])
        save(all)
    }
    /// Writes down how a run ended. A version that has worked is not marked as not working by a later failure of the
    /// same version: the failure is kept in its note.
    static func outcome(_ t: Trial, log: String, page: RunPage?, seconds: Int?, counts: Bool) {
        change(t) { v in
            let works = t.state == .running || t.state == .ready
            v.at = Date()
            if counts { v.runs += 1 }
            if works || !v.worked {
                v.outcome = t.state.rawValue; v.plan = t.plan ?? v.plan
                // The plan is kept in its own words, without the line that says it came from the record.
                if let why = v.plan?.why { v.plan?.why = why.replacingOccurrences(of: "^Run the way its record says[^.]*\\. ", with: "", options: .regularExpression) }
                v.note = t.note.isEmpty ? nil : t.note; v.log = String(log.suffix(6000)); v.seconds = seconds
                if let page { v.page = page }
            } else { v.note = String("It worked before. On \(day(v.at)) the same version ended as \"\(t.state.rawValue)\": \(t.note)".prefix(1200)) }
            v.worked = v.worked || works
        }
    }
    static func day(_ date: Date) -> String { let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; return f.string(from: date) }
}

/// The record of one repository, shown in a window of its own.
@MainActor
enum RecordWindow {
    private static var windows: [String: NSWindow] = [:]
    static func open(repo: String, directory: String) {
        let key = "\(repo)\n\(directory)"
        if let w = windows[key] { w.close() }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 520), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        w.title = "Record of \(repo)"
        w.contentView = NSHostingView(rootView: RecordView(repo: repo, versions: (Records.of(repo, directory)?.versions ?? []).sorted { $0.at > $1.at }))
        w.isReleasedWhenClosed = false
        w.center()
        w.makeKeyAndOrderFront(nil)
        windows[key] = w
    }
}

struct RecordView: View {
    let repo: String
    let versions: [RunVersion]
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("How each version of \(repo) ran here. This is kept when its files are deleted, and used to run it again.").foregroundStyle(.secondary)
                if versions.isEmpty { Text("Nothing is recorded yet.") }
                ForEach(versions) { v in
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Version \(String(v.version.prefix(7))): \(v.worked ? "worked" : "did not work") (\(v.outcome)), \(Records.day(v.at)), run \(v.runs) time\(v.runs == 1 ? "" : "s")\(v.seconds.map { ", \($0) s" } ?? "")").font(.headline)
                        if let plan = v.plan {
                            Text(plan.why).font(.callout)
                            if let install = plan.install { Text("Set up with: \(install)").font(.system(.caption, design: .monospaced)).textSelection(.enabled) }
                            if let start = v.startWith ?? plan.start { Text("Started with: \(start)").font(.system(.caption, design: .monospaced)).textSelection(.enabled) }
                        } else { Text("No way of running it was found.").font(.callout) }
                        let changed = [v.startWith.map { _ in "a start command of your own" }, v.database ? "a \(Databases.names[v.databaseKind ?? "sqlite"] ?? "") database of its own" : nil, v.edits.isEmpty ? nil : "files changed here: \(v.edits.map(\.path).joined(separator: ", "))"].compactMap { $0 }
                        Text(changed.isEmpty ? "Nothing was changed to make it run." : "Changed to make it run: \(changed.joined(separator: "; ")).").font(.callout)
                        if let page = v.page { Text(page.status == 0 ? "Its page, shown from its folder, is titled \"\(page.title ?? "(no title)")\"." : "Its page answered \(page.status), titled \"\(page.title ?? "(no title)")\".").font(.callout) }
                        if let note = v.note { Text(note).font(.caption).foregroundStyle(.secondary) }
                        if !v.log.isEmpty { Text(String(v.log.suffix(700))).font(.system(.caption2, design: .monospaced)).foregroundStyle(.secondary).textSelection(.enabled) }
                    }
                    .accessibilityElement(children: .combine).accessibilityIdentifier("record-version-\(String(v.version.prefix(7)))")
                    Divider()
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(minWidth: 560, minHeight: 360)
    }
}
