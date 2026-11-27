// The native app proving itself end to end: started with `--prove <folder>` it opens its real window and takes
// the example projects through the same paths the buttons use (paste an address, wait, look at the page that is
// shown inside the window, type to a tool, keep a copy, stop, remove), checking each step and saving pictures.
// scripts/prove-native.ts runs it against a stand-in for GitHub.
import SwiftUI
import WebKit

/// The web views now on screen, by trial, so the proof can read what a person would see in them.
@MainActor
enum WebViews {
    static var shown: [String: WKWebView] = [:]
}

@MainActor
final class Proof {
    static var folder: URL?
    private let store: TrialStore
    private let out: URL
    private var failures = 0

    init(store: TrialStore, out: URL) { self.store = store; self.out = out }

    private func check(_ ok: Bool, _ what: String) {
        print("\(ok ? "PASS" : "FAIL") \(what)"); fflush(stdout)
        if !ok { failures += 1 }
    }
    private func sleep(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
    private func trial(_ id: String) -> Trial? { store.trials.first { $0.id == id } }

    /// Types an address into the store the way the Run button does, and waits until it is no longer working.
    private func tryIt(_ address: String, seconds: Double = 600) async -> Trial? {
        store.start(address)
        guard let id = store.selected else { return nil }
        var waited = 0.0
        while trial(id)?.state == .working && waited < seconds { await sleep(0.5); waited += 0.5 }
        return trial(id)
    }

    /// What the page shown inside the window says, read from the web view itself.
    private func pageText(_ id: String) async -> String {
        for _ in 0..<40 {
            if let view = WebViews.shown[id], !view.isLoading, let text = try? await view.evaluateJavaScript("document.body ? document.body.innerText : ''") as? String, !text.isEmpty { return text }
            await sleep(0.25)
        }
        return ""
    }

    private func savePNG(_ image: NSImage?, _ name: String) {
        guard let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let data = rep.representation(using: .png, properties: [:]) else { return }
        try? data.write(to: out.appendingPathComponent("native-\(name).png"))
    }

    /// A picture of the app's own window, as it is on screen, taken by macOS's screenshot tool for this one window
    /// (nothing else on the screen is captured). If that is not allowed, the picture is drawn from the window's
    /// contents instead, which is less faithful.
    private func picture(_ name: String, web id: String? = nil) async {
        guard let window = NSApp.windows.first(where: { $0.isVisible }), let content = window.contentView else { return }
        let file = out.appendingPathComponent("native-\(name).png")
        try? FileManager.default.removeItem(at: file)
        window.orderFrontRegardless()
        await sleep(0.4)
        let shot = Process()
        shot.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        shot.arguments = ["-x", "-o", "-l", String(window.windowNumber), file.path]
        shot.standardError = Pipe()
        if (try? shot.run()) != nil { shot.waitUntilExit() }
        if let size = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? Int, size > 20_000 { return }

        guard let rep = content.bitmapImageRepForCachingDisplay(in: content.bounds) else { return }
        content.cacheDisplay(in: content.bounds, to: rep)
        var page: (image: NSImage, frame: NSRect)?
        if let id, let view = WebViews.shown[id], view.window != nil, let snap = try? await view.takeSnapshot(configuration: nil) {
            var frame = view.convert(view.bounds, to: content)
            if content.isFlipped { frame.origin.y = content.bounds.height - frame.maxY }
            page = (snap, frame)
        }
        let image = NSImage(size: content.bounds.size)
        image.lockFocus()
        NSApp.effectiveAppearance.performAsCurrentDrawingAppearance {
            NSColor.windowBackgroundColor.setFill()
            NSRect(origin: .zero, size: content.bounds.size).fill()
        }
        rep.draw(in: NSRect(origin: .zero, size: content.bounds.size))
        if let page { page.image.draw(in: page.frame) }
        image.unlockFocus()
        savePNG(image, name)
        print("NOTE picture \(name) was drawn from the window's contents; the screenshot tool was not allowed")
    }

    func run() async {
        await sleep(1.5)
        let window = NSApp.windows.first { $0.isVisible }
        check(window != nil, "the app's window is open (\(window?.title ?? "none"), \(Int(window?.frame.width ?? 0)) by \(Int(window?.frame.height ?? 0)))")
        await picture("01-empty")

        // A plain page: shown inside the window from its files.
        if let t = await tryIt("https://github.com/examples/plain-page") {
            check(t.state == .running && t.pageFolder != nil && t.licence == "MIT", "plain-page: \(t.state.rawValue). \(t.why) Licence \(t.licence ?? "none")")
            let text = await pageText(t.id)
            check(text.contains("Plain page example") && text.contains("Its script ran in the browser"), "plain-page: the window shows the page, and its script ran")
            await picture("02-plain-page", web: t.id)
        } else { check(false, "plain-page: nothing started") }

        // Three programs that serve a page, and a page that has to be built.
        var nodeSite: String?
        for (name, title, wide) in [("node-site", "Node site example", false), ("python-site", "Python site example", false), ("go-site", "Go site example", true), ("built-page", "Built page example", false)] {
            guard let t = await tryIt("examples/\(name)") else { check(false, "\(name): nothing started"); continue }
            check(t.state == .running, "\(name): \(t.state.rawValue). \(t.why)\(t.note.isEmpty ? "" : " Note: \(t.note)")")
            if name == "node-site" { nodeSite = t.id }
            if name != "built-page" { check(t.note.contains("other devices on your network can reach it") == wide, wide ? "\(name): the window warns that other devices can reach it" : "\(name): no warning, it listens on this Mac only") }
            let text = await pageText(t.id).replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\t", with: " ")
            check(text.contains(title), "\(name): the window shows \"\(title)\"")
            if name != "built-page" {
                check(text.contains("list /Users refused") && text.contains("write outside its own folder refused") && text.contains("write inside its own folder ALLOWED"), "\(name): the running program reports it could not list /Users or write outside its folder, and could write inside it")
            }
            await picture("03-\(name)", web: t.id)
        }
        check(!FileManager.default.fileExists(atPath: "/private/tmp/coolimac-example-outside"), "no example program managed to write its file outside its folder")

        // Two tools, typed to through the command box's own path.
        for (name, command, says) in [("node-tool", "node cli.ts Coolimac", "Hello, Coolimac, from the Node tool. list /Users: refused"), ("rust-tool", "cargo run --release -q -- Coolimac", "Hello, Coolimac, from the Rust tool. list /Users: refused")] {
            guard let t = await tryIt("examples/\(name)") else { check(false, "\(name): nothing started"); continue }
            check(t.state == .ready && t.isTool, "\(name): \(t.state.rawValue). \(t.note)")
            store.type(command, to: t.id)
            var waited = 0.0
            while (trial(t.id)?.busy ?? false || !(trial(t.id)?.output.contains(says) ?? false)) && waited < 300 { await sleep(0.5); waited += 0.5 }
            check(trial(t.id)?.output.contains(says) ?? false, "\(name): typed \"\(command)\" and it answered \"\(says)\"")
            await picture("05-\(name)")
        }

        // A repository that only runs in Docker.
        if let t = await tryIt("examples/docker-only") {
            check(t.state == .cannot && t.note.contains("Docker, which needs a Linux machine"), "docker-only: \(t.state.rawValue). \(t.note)")
        }
        await picture("06-all-tried")

        // Keep a copy, stop, remove.
        if let id = nodeSite, let port = trial(id)?.port {
            let destination = FileManager.default.temporaryDirectory.appendingPathComponent("coolimac-kept-\(UUID().uuidString)")
            try? FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
            let kept = try? store.keepCopy(of: id, in: destination)
            check(kept.map { FileManager.default.fileExists(atPath: $0.appendingPathComponent("server.ts").path) } ?? false, "node-site: Keep a copy put its files in \(kept?.path ?? "nowhere")")
            if let kept { try? FileManager.default.removeItem(at: kept.deletingLastPathComponent()) }
            check(Engine.answers(port: port), "node-site: its page answers on port \(port) before Stop")
            store.stop(id)
            await sleep(1)
            check(!Engine.answers(port: port) && trial(id)?.state == .stopped, "node-site: after Stop its page no longer answers and it reads \"\(trial(id)?.state.rawValue ?? "")\"")
        } else { check(false, "node-site: no running trial to keep, stop and remove") }

        let count = { ((try? FileManager.default.contentsOfDirectory(atPath: Engine.trialsRoot.path)) ?? []).count }
        check(count() == 7, "before removing, the app holds \(count()) trial folders (docker-only's was not kept)")
        for t in store.trials { store.remove(t.id) }
        await sleep(1)
        check(store.trials.isEmpty && count() == 0, "after Remove on each, the list is empty and no trial folder is left on disk")
        await picture("08-all-removed")

        print(failures == 0 ? "\nevery step passed" : "\n\(failures) step(s) failed"); fflush(stdout)
        store.stopEverything()
        exit(failures == 0 ? 0 : 1)
    }
}
