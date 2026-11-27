// The editor in the app's Files and Write code windows: Monaco, the editor the owner's compiler project uses,
// shown in a web view from the app's own copy of it (Resources/monaco). If that copy is missing, a plain text
// box is used instead.
import SwiftUI
import WebKit

enum EditorLanguage {
    private static let byEnding: [String: String] = ["js": "javascript", "mjs": "javascript", "cjs": "javascript", "jsx": "javascript", "ts": "typescript", "tsx": "typescript", "py": "python", "go": "go", "rs": "rust", "swift": "swift", "c": "c", "h": "c", "cpp": "cpp", "rb": "ruby", "pl": "perl", "php": "php", "sh": "shell", "java": "java", "lua": "lua", "html": "html", "css": "css", "scss": "scss", "json": "json", "md": "markdown", "yml": "yaml", "yaml": "yaml", "toml": "ini", "xml": "xml", "vue": "html", "svelte": "html", "sql": "sql"]
    static func of(file: String) -> String { byEnding[(file as NSString).pathExtension.lowercased()] ?? "plaintext" }
}

struct CodeEditor: View {
    @Binding var text: String
    var language: String
    private static var page: URL? {
        guard let url = Bundle.main.resourceURL?.appendingPathComponent("monaco/index.html"), FileManager.default.fileExists(atPath: url.path) else { return nil }
        return url
    }
    var body: some View {
        if let page = CodeEditor.page { MonacoView(text: $text, language: language, page: page) }
        else { TextEditor(text: $text).font(.system(.body, design: .monospaced)) }
    }
}

struct MonacoView: NSViewRepresentable {
    @Binding var text: String
    var language: String
    let page: URL

    final class Coordinator: NSObject, WKScriptMessageHandler {
        var parent: MonacoView
        var shown = ""        // what the editor holds, as far as the app knows
        var shownLanguage = ""
        var ready = false
        weak var view: WKWebView?
        init(_ parent: MonacoView) { self.parent = parent }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? String else { return }
            if body == "\u{0}ready" { ready = true; push(force: true); return }
            shown = body
            if parent.text != body { parent.text = body }
        }
        /// Sends the app's text to the editor when it differs from what the editor holds.
        func push(force: Bool = false) {
            guard ready, let view, force || parent.text != shown || parent.language != shownLanguage else { return }
            shown = parent.text; shownLanguage = parent.language
            guard let data = try? JSONSerialization.data(withJSONObject: [parent.text, parent.language]), let args = String(data: data, encoding: .utf8) else { return }
            view.evaluateJavaScript("setText(...\(args))")
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(context.coordinator, name: "changed")
        let view = WKWebView(frame: .zero, configuration: config)
        context.coordinator.view = view
        view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        return view
    }
    func updateNSView(_ nsView: WKWebView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.push()
    }
}
