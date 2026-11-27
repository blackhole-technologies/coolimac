// "Write code and run it": compiler's editor-and-run, in the languages this Mac has, inside the seal, with the time
// and memory limits of one run. The same list and the same commands as the web app (src/tryrepo.ts).
import Foundation
import SwiftUI

struct Language: Identifiable, Hashable {
    let id: String
    let name: String
    let tool: String
    let file: String
    let run: String
    let sample: String
}

enum Languages {
    static let all: [Language] = [
        Language(id: "javascript", name: "JavaScript", tool: "node", file: "main.js", run: "node main.js", sample: "console.log(\"Hello from JavaScript\");"),
        Language(id: "typescript", name: "TypeScript", tool: "node", file: "main.ts", run: "node main.ts", sample: "const who: string = \"TypeScript\";\nconsole.log(`Hello from ${who}`);"),
        Language(id: "python", name: "Python", tool: "python3", file: "main.py", run: "python3 main.py", sample: "print(\"Hello from Python\")"),
        Language(id: "go", name: "Go", tool: "go", file: "main.go", run: "go run main.go", sample: "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(\"Hello from Go\")\n}"),
        Language(id: "rust", name: "Rust", tool: "cargo", file: "main.rs", run: "rustc -O -o main main.rs && ./main", sample: "fn main() {\n    println!(\"Hello from Rust\");\n}"),
        Language(id: "swift", name: "Swift", tool: "swiftc", file: "main.swift", run: "swiftc -O -o main main.swift && ./main", sample: "print(\"Hello from Swift\")"),
        Language(id: "c", name: "C", tool: "cc", file: "main.c", run: "cc -O2 -o main main.c && ./main", sample: "#include <stdio.h>\n\nint main(void) {\n    puts(\"Hello from C\");\n    return 0;\n}"),
        Language(id: "cpp", name: "C++", tool: "cc", file: "main.cpp", run: "c++ -std=c++17 -O2 -o main main.cpp && ./main", sample: "#include <iostream>\n\nint main() {\n    std::cout << \"Hello from C++\" << std::endl;\n}"),
        Language(id: "ruby", name: "Ruby", tool: "ruby", file: "main.rb", run: "ruby main.rb", sample: "puts \"Hello from Ruby\""),
        Language(id: "perl", name: "Perl", tool: "perl", file: "main.pl", run: "perl main.pl", sample: "print \"Hello from Perl\\n\";"),
        Language(id: "php", name: "PHP", tool: "php", file: "main.php", run: "php main.php", sample: "<?php\necho \"Hello from PHP\\n\";"),
        Language(id: "bash", name: "Bash", tool: "bash", file: "main.sh", run: "bash main.sh", sample: "echo \"Hello from Bash\""),
        Language(id: "java", name: "Java", tool: "java", file: "Main.java", run: "java Main.java", sample: "public class Main {\n    public static void main(String[] args) {\n        System.out.println(\"Hello from Java\");\n    }\n}"),
        Language(id: "lua", name: "Lua", tool: "lua", file: "main.lua", run: "lua main.lua", sample: "print(\"Hello from Lua\")"),
        Language(id: "deno", name: "Deno", tool: "deno", file: "main.ts", run: "deno run main.ts", sample: "console.log(\"Hello from Deno\");"),
        Language(id: "bun", name: "Bun", tool: "bun", file: "main.ts", run: "bun run main.ts", sample: "console.log(\"Hello from Bun\");"),
    ]

    /// Whether a language's tool is really on this Mac. macOS ships a `java` that only says Java is not installed.
    private static func usable(_ l: Language) -> Bool {
        guard Engine.toolPath(l.tool) != nil else { return false }
        guard l.tool == "java" else { return true }
        let check = Process()
        check.executableURL = URL(fileURLWithPath: "/usr/libexec/java_home")
        check.standardOutput = Pipe(); check.standardError = Pipe()
        guard (try? check.run()) != nil else { return false }
        check.waitUntilExit()
        return check.terminationStatus == 0
    }
    static let available: [Language] = all.filter(usable)
}

extension Languages {
    /// Runs a language's starter once through the app's engine, inside the seal, and gives back what it printed.
    /// Used by `Coolimac --languages`, which checks every language without the window.
    static func check(_ l: Language) -> (output: String, status: Int32) {
        let id = "scratch" + UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
        let trial = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true)
        let src = trial.appendingPathComponent("src", isDirectory: true)
        defer { Engine.removeFolder(of: id) }
        let lock = NSLock()
        var output = ""
        do {
            try FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
            try l.sample.write(to: src.appendingPathComponent(l.file), atomically: true, encoding: .utf8)
            let started = try Engine.runSealed(trial: trial, folder: src, tools: [l.tool], command: l.run) { text in lock.lock(); output += text; lock.unlock() }
            started.process.waitUntilExit()
            Thread.sleep(forTimeInterval: 0.3)
            lock.lock(); defer { lock.unlock() }
            return (output, started.process.terminationStatus)
        } catch { return (error.localizedDescription, -1) }
    }
}

extension TrialStore {
    /// Runs a piece of code once, inside the seal, in a folder of its own that is removed afterwards.
    func runCode(_ language: Language, _ code: String) {
        guard !codeBusy, !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let id = "scratch" + UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
        let trial = Engine.trialsRoot.appendingPathComponent(id, isDirectory: true)
        let src = trial.appendingPathComponent("src", isDirectory: true)
        codeOutput = ""
        do {
            try FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
            try code.write(to: src.appendingPathComponent(language.file), atomically: true, encoding: .utf8)
            let started = try Engine.runSealed(trial: trial, folder: src, tools: [language.tool], command: language.run) { [weak self] text in
                Task { @MainActor in self?.codeOutput += text }
            }
            codeBusy = true
            codeProcess = started.process
            Task {
                let began = Date()
                while started.process.isRunning {
                    try? await Task.sleep(nanoseconds: 500_000_000)
                    guard started.process.isRunning else { break }
                    if Date().timeIntervalSince(began) > Engine.runSeconds { Engine.stop(started.process); codeOutput += "\nIt was stopped: it ran longer than \(Int(Engine.runSeconds / 60)) minutes, the most one run may take.\n"; break }
                    if Engine.memoryMb(started.process) > Engine.memoryLimitMb { Engine.stop(started.process); codeOutput += "\nIt was stopped: it was using more than the \(Engine.memoryLimitMb) MB one run may use.\n"; break }
                }
            }
            Task.detached {
                started.process.waitUntilExit()
                let code = started.process.terminationStatus
                await MainActor.run {
                    self.codeBusy = false
                    self.codeProcess = nil
                    if code != 0 && !self.codeOutput.contains("It was stopped") { self.codeOutput += "\n[exit code \(code)]\n" }
                    if self.codeOutput.isEmpty { self.codeOutput = "(it printed nothing)" }
                }
                Engine.removeFolder(of: id)
            }
        } catch {
            codeOutput = error.localizedDescription
            Engine.removeFolder(of: id)
        }
    }
    func stopCode() { if let p = codeProcess { Engine.stop(p) } }
}

/// The "Write code" window: one, brought to the front when asked for again.
@MainActor
enum CodeWindow {
    private static var window: NSWindow?

    static func open(_ store: TrialStore) {
        if window == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 560), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
            w.title = "Write code"
            w.contentView = NSHostingView(rootView: CodeSheet().environmentObject(store))
            w.isReleasedWhenClosed = false
            w.center()
            window = w
        }
        window?.makeKeyAndOrderFront(nil)
    }
    static func close() { window?.close() }
}

struct CodeSheet: View {
    @EnvironmentObject var store: TrialStore
    @State private var language = Languages.available.first
    @State private var code = Languages.available.first?.sample ?? ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Write code and run it").font(.headline)
            Text("It runs once on this Mac inside the same seal, with a time and memory limit, in a folder that is removed afterwards. The languages are the ones this Mac has.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                Picker("Language", selection: $language) {
                    ForEach(Languages.available) { l in Text(l.name).tag(Optional(l)) }
                }
                .frame(width: 240).accessibilityIdentifier("code-language")
                .onChange(of: language) { next in
                    // Changing the language swaps in its starter, unless the code has been changed from a starter.
                    if let next, Languages.all.contains(where: { $0.sample == code }) { code = next.sample }
                }
                Spacer()
                if store.codeBusy { Button("Stop") { store.stopCode() } }
                else { Button("Run") { if let language { store.runCode(language, code) } }.keyboardShortcut(.return, modifiers: .command).accessibilityLabel("Run the code").accessibilityIdentifier("code-run") }
                Button("Close") { CodeWindow.close() }.accessibilityIdentifier("code-close")
            }
            CodeEditor(text: $code, language: language.map { $0.id == "bash" ? "shell" : ($0.id == "deno" || $0.id == "bun") ? "typescript" : $0.id } ?? "plaintext")
                .frame(minHeight: 200)
                .border(Color.secondary.opacity(0.3))
                .accessibilityLabel("Code").accessibilityIdentifier("code-editor")
            ScrollView {
                Text(store.codeBusy && store.codeOutput.isEmpty ? "Running." : store.codeOutput)
                    .font(.system(.body, design: .monospaced)).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("code-output")
            }
            .frame(minHeight: 120, maxHeight: 220)
        }
        .padding(16)
        .frame(minWidth: 680, minHeight: 520)
    }
}
