// A tried repository's files, to read and change (compiler's editor, kept plain): the same rules as the web app.
// Only text files of the project are listed; what tools put there (packages, builds) is left out; a path must stay
// inside the project's folder.
import Foundation
import SwiftUI

enum ProjectFiles {
    private static let notSource: Set<String> = ["node_modules", ".venv", "venv", ".git", "target", "dist", "build", ".next", "__pycache__", ".cache", "vendor"]
    private static let binary = "\\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp[34]|wav|ogg|webm|zip|gz|pdf|glb|hdr|bin|wasm|lockb)$"

    /// The text files of a project, as paths inside it.
    static func list(_ project: URL) -> [String] {
        let root = project.realPath
        var found: [String] = []
        func walk(_ dir: URL, _ depth: Int) {
            guard let entries = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .isRegularFileKey, .fileSizeKey]) else { return }
            for e in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                if found.count >= 1500 { return }
                let name = e.lastPathComponent
                let values = try? e.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey, .fileSizeKey])
                if values?.isDirectory == true { if depth < 8 && !notSource.contains(name) { walk(e, depth + 1) } }
                else if values?.isRegularFile == true, (values?.fileSize ?? 0) <= 1_000_000, name != ".coolimac-app", name.range(of: binary, options: [.regularExpression, .caseInsensitive]) == nil {
                    found.append(String(e.path.dropFirst(root.path.count + 1)))
                }
            }
        }
        walk(root, 0)
        return found
    }

    /// A file of the project by its path inside it, checked to be inside it and not a link out of it.
    private static func file(_ project: URL, _ path: String) throws -> URL {
        let root = project.realPath
        let parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !path.isEmpty, !path.hasPrefix("/"), !parts.contains(".."), !parts.contains("") else { throw EngineError.message("That is not a file of this repository.") }
        let url = root.appendingPathComponent(path)
        let parent = url.deletingLastPathComponent().realPath
        guard parent.path == root.path || parent.path.hasPrefix(root.path + "/") else { throw EngineError.message("That is not a file of this repository.") }
        if FileManager.default.fileExists(atPath: url.path), url.realPath.path != parent.appendingPathComponent(url.lastPathComponent).path { throw EngineError.message("That is not a file of this repository.") }
        return url
    }

    static func read(_ project: URL, _ path: String) throws -> String {
        let data = try Data(contentsOf: try file(project, path))
        guard data.count <= 1_000_000, !data.prefix(8000).contains(0), let text = String(data: data, encoding: .utf8) else { throw EngineError.message("That file is not text, or is too large to change here.") }
        return text
    }

    static func write(_ project: URL, _ path: String, _ content: String) throws {
        guard content.utf8.count <= 1_000_000 else { throw EngineError.message("That is too large to save here.") }
        try content.write(to: try file(project, path), atomically: true, encoding: .utf8)
    }
}

extension TrialStore {
    /// The project folder of a trial, for its files.
    func projectFolder(_ id: String) -> URL? {
        guard let trial = trials.first(where: { $0.id == id }) else { return nil }
        let src = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true).appendingPathComponent("src")
        return trial.directory.isEmpty ? src : src.appendingPathComponent(trial.directory)
    }
}

/// The files window of one trial.
@MainActor
enum FilesWindow {
    private static var windows: [String: NSWindow] = [:]

    static func open(_ store: TrialStore, _ trial: Trial) {
        if let w = windows[trial.id], w.isVisible { w.makeKeyAndOrderFront(nil); return }
        guard let project = store.projectFolder(trial.id) else { return }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 600), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        w.title = "Files of \(trial.repo)"
        w.contentView = NSHostingView(rootView: FilesView(project: project, inTab: trial.inTab, saved: { [weak store] path, text in store?.recordEdit(trial.id, path, text) }))
        w.isReleasedWhenClosed = false
        w.center()
        w.makeKeyAndOrderFront(nil)
        windows[trial.id] = w
    }
}

struct FilesView: View {
    let project: URL
    let inTab: Bool
    /// Told of each file saved, so the change goes into the run record.
    var saved: (String, String) -> Void = { _, _ in }
    @State private var files: [String] = []
    @State private var chosen: String?
    @State private var text = ""
    @State private var note = "Choose a file."

    var body: some View {
        HSplitView {
            List(files, id: \.self, selection: $chosen) { Text($0).font(.system(.callout, design: .monospaced)).lineLimit(1) }
                .frame(minWidth: 220, idealWidth: 280, maxWidth: 380)
                .accessibilityIdentifier("files-list")
            VStack(alignment: .leading, spacing: 8) {
                CodeEditor(text: $text, language: EditorLanguage.of(file: chosen ?? ""))
                    .border(Color.secondary.opacity(0.3))
                    .accessibilityLabel("File").accessibilityIdentifier("files-editor")
                HStack {
                    Button("Save") {
                        guard let chosen else { return }
                        do { try ProjectFiles.write(project, chosen, text); saved(chosen, text); note = "Saved \(chosen). " + (inTab ? "It runs in the browser tab, so the change shows when its page is reloaded." : "A running program has to be stopped and woken to pick up a change.") }
                        catch { note = error.localizedDescription }
                    }
                    .disabled(chosen == nil).accessibilityLabel("Save the file").accessibilityIdentifier("files-save")
                    Text(note).font(.callout).foregroundStyle(.secondary).accessibilityIdentifier("files-note")
                }
            }
            .padding(10)
            .frame(minWidth: 420)
        }
        .frame(minWidth: 760, minHeight: 480)
        .onAppear { files = ProjectFiles.list(project) }
        .onChange(of: chosen) { next in
            guard let next else { return }
            do { text = try ProjectFiles.read(project, next); note = next } catch { text = ""; note = error.localizedDescription }
        }
    }
}
