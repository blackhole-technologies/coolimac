// The window: a box to paste a GitHub address, the list of repositories being tried, and the running one shown
// inside the app. Started with `--selftest <folder>` it runs a local project through the engine with no window
// and prints what it served, which is how the build is checked.
import SwiftUI
import WebKit
import UniformTypeIdentifiers

@main
enum Main {
    static func main() {
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "--selftest"), args.count > i + 1 {
            exit(selfTest(folder: URL(fileURLWithPath: args[i + 1])))
        }
        // Prints the seal the app would write for a folder, so it can be compared with the web app's.
        if let i = args.firstIndex(of: "--print-seal"), args.count > i + 2, let port = Int(args[i + 2]), let home = Engine.nodeHome() {
            print(Engine.sealProfile(trial: URL(fileURLWithPath: args[i + 1]).realPath, nodeHome: home, proxyPort: port), terminator: "")
            exit(0)
        }
        // Keeps the proxy running and prints its port, so its refusals can be checked from outside.
        if args.contains("--proxy-only") {
            guard let port = try? Egress.start() else { exit(1) }
            print(port); fflush(stdout)
            dispatchMain()
        }
        CoolimacApp.main()
    }
}

struct CoolimacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @StateObject private var store = TrialStore()

    var body: some Scene {
        WindowGroup("Coolimac") {
            ContentView()
                .environmentObject(store)
                .frame(minWidth: 980, minHeight: 620)
                .onAppear { delegate.store = store }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    var store: TrialStore?
    func applicationDidFinishLaunching(_ notification: Notification) { NSApp.setActivationPolicy(.regular); NSApp.activate(ignoringOtherApps: true) }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { MainActor.assumeIsolated { store?.stopEverything() } }
}

struct ContentView: View {
    @EnvironmentObject var store: TrialStore
    @State private var address = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                TextField("https://github.com/owner/name", text: $address)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(run)
                Button("Run", action: run)
                    .keyboardShortcut(.defaultAction)
                    .disabled(RepoRef.parse(address) == nil)
            }
            .padding(12)
            Text("Paste a public GitHub repository. It runs directly on this Mac, sealed by macOS so it cannot reach your files. No Docker and no Linux machine.")
                .font(.callout).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12).padding(.bottom, 10)
            Divider()
            HSplitView {
                List(selection: $store.selected) {
                    ForEach(store.trials) { trial in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(trial.repo + (trial.directory.isEmpty ? "" : " /\(trial.directory)")).font(.headline)
                            Text(trial.state.rawValue).font(.subheadline)
                                .foregroundStyle(trial.state == .running ? Color.green : trial.state == .working ? Color.secondary : Color.orange)
                        }
                        .padding(.vertical, 3)
                        .tag(trial.id)
                    }
                }
                .frame(minWidth: 230, idealWidth: 260, maxWidth: 340)
                Detail(trial: store.trials.first { $0.id == store.selected })
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private func run() {
        guard RepoRef.parse(address) != nil else { return }
        store.start(address)
        address = ""
    }
}

struct Detail: View {
    @EnvironmentObject var store: TrialStore
    let trial: Trial?

    var body: some View {
        if let trial {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(trial.why.isEmpty ? trial.state.rawValue : trial.why)
                        Text(trial.licence.map { "Licence: \($0). Respecting it is up to you." } ?? "No licence was found. Respecting the owner's rights is up to you.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Remove", role: .destructive) { store.remove(trial.id) }
                }
                .padding(10)
                Divider()
                if trial.state == .running, let folder = trial.pageFolder {
                    RepoWebView(source: .folder(folder)).id(trial.id)
                } else if trial.state == .running, let port = trial.port {
                    RepoWebView(source: .port(port)).id(trial.id)
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 10) {
                            if !trial.note.isEmpty { Text(trial.note).textSelection(.enabled) }
                            if !trial.output.isEmpty { Text(trial.output).font(.system(.caption, design: .monospaced)).textSelection(.enabled) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                    }
                }
            }
        } else {
            Text("Paste a GitHub address above and press Run.").foregroundStyle(.secondary)
        }
    }
}

/// Shows a running repository inside the app: a page from its files, or a program on its port.
struct RepoWebView: NSViewRepresentable {
    enum Source { case folder(URL), port(Int) }
    let source: Source

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        if case .folder(let folder) = source { config.setURLSchemeHandler(FolderHandler(folder: folder), forURLScheme: "repo") }
        let view = WKWebView(frame: .zero, configuration: config)
        switch source {
        case .folder: view.load(URLRequest(url: URL(string: "repo://page/")!))
        case .port(let port): view.load(URLRequest(url: URL(string: "http://127.0.0.1:\(port)/")!))
        }
        return view
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}
}

/// Serves a page's files to the web view. A link that points outside the folder is not followed.
final class FolderHandler: NSObject, WKURLSchemeHandler {
    private let base: String
    init(folder: URL) { base = folder.realPath.path }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var file = URL(fileURLWithPath: base).appendingPathComponent(url.path.removingPercentEncoding ?? url.path)
        var isDirectory: ObjCBool = false
        if FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), isDirectory.boolValue { file.appendPathComponent("index.html") }
        let real = file.realPath.path
        guard real == base || real.hasPrefix(base + "/"), let data = FileManager.default.contents(atPath: real) else {
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!)
            task.didFinish()
            return
        }
        let type = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let headers = ["Content-Type": type, "Content-Length": String(data.count), "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Runs a local project folder through the engine with no window: copy, choose, seal, start, fetch, stop, remove.
func selfTest(folder: URL) -> Int32 {
    let id = "selftest-" + UUID().uuidString.lowercased()
    let trial = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true)
    defer { Engine.removeFolder(of: id) }
    do {
        try FileManager.default.createDirectory(at: trial, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: folder, to: trial.appendingPathComponent("src"))
        let project = trial.appendingPathComponent("src")
        guard case .run(let kind, let why) = Engine.choosePlan(files: Engine.topFiles(of: project)) else { print("cannot run this folder"); return 1 }
        print("plan: \(kind.rawValue). \(why)")
        guard kind == .node else { print("page folder: \(project.path)"); return 0 }
        let started = try Engine.startNode(trial: trial, folder: project) { _ in }
        defer { Engine.stop(started.process) }
        var up = false
        for _ in 0..<120 where !up && started.process.isRunning { up = Engine.answers(port: started.port); if !up { Thread.sleep(forTimeInterval: 1) } }
        guard up else { print("did not start. output:\n" + ((try? String(contentsOf: started.log, encoding: .utf8)) ?? "")); return 1 }
        let body = try String(contentsOf: URL(string: "http://127.0.0.1:\(started.port)/")!, encoding: .utf8)
        print(body)
        return 0
    } catch {
        print("failed: \(error.localizedDescription)")
        return 1
    }
}
