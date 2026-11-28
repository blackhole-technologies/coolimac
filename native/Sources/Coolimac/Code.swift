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
    /// For a language run in Docker: compiler's image for it (`compiler-<image>:latest`) and what is run before it.
    var image: String? = nil
    var setup: String? = nil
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
    /// The languages this Mac has no tool for, run in the images the owner's compiler project built for them, with
    /// compiler's own commands (the same list as the web app's `src/dockerlang.ts`). Nothing is built or downloaded:
    /// a language whose image is not on this Mac is not offered.
    static let docker: [Language] = [
        Language(id: "php", name: "PHP (in Docker)", tool: "docker", file: "main.php", run: "php main.php", sample: "<?php\necho \"Hello from PHP\\n\";", image: "php", setup: nil),
        Language(id: "java", name: "Java (in Docker)", tool: "docker", file: "Main.java", run: "java -cp /tmp/out Main", sample: "public class Main {\n    public static void main(String[] args) {\n        System.out.println(\"Hello from Java\");\n    }\n}", image: "jvm", setup: "javac -d /tmp/out Main.java"),
        Language(id: "kotlin", name: "Kotlin (in Docker)", tool: "docker", file: "main.kt", run: "java -jar /tmp/main.jar", sample: "fun main() {\n    println(\"Hello from Kotlin\")\n}", image: "jvm", setup: "kotlinc main.kt -include-runtime -d /tmp/main.jar 2>&1 | grep -v '^warning'; test -f /tmp/main.jar"),
        Language(id: "groovy", name: "Groovy (in Docker)", tool: "docker", file: "main.groovy", run: "groovy main.groovy", sample: "println \"Hello from Groovy\"", image: "jvm", setup: nil),
        Language(id: "csharp", name: "C# (in Docker)", tool: "docker", file: "main.cs", run: "dotnet /tmp/out/cs.dll", sample: "using System;\n\nclass Program {\n    static void Main() {\n        Console.WriteLine(\"Hello from C#\");\n    }\n}", image: "dotnet", setup: "cp main.cs /opt/cs/ && cd /opt/cs && dotnet build -c Release -o /tmp/out --nologo -v q -clp:NoSummary 2>&1 | grep -v 'warning' ; test -f /tmp/out/cs.dll"),
        Language(id: "lua", name: "Lua (in Docker)", tool: "docker", file: "main.lua", run: "lua5.4 main.lua", sample: "print(\"Hello from Lua\")", image: "poly", setup: nil),
        Language(id: "haskell", name: "Haskell (in Docker)", tool: "docker", file: "main.hs", run: "/tmp/main", sample: "main :: IO ()\nmain = putStrLn \"Hello from Haskell\"", image: "poly", setup: "ghc -v0 -O0 -outputdir /tmp/hs -o /tmp/main main.hs"),
        Language(id: "r", name: "R (in Docker)", tool: "docker", file: "main.R", run: "Rscript main.R", sample: "cat(\"Hello from R\\n\")", image: "poly", setup: nil),
        Language(id: "pascal", name: "Pascal (in Docker)", tool: "docker", file: "main.pas", run: "/tmp/main", sample: "program Hello;\nbegin\n  writeln('Hello from Pascal');\nend.", image: "poly", setup: "fpc -v0 -o/tmp/main main.pas >/tmp/fpc.log 2>&1 || (cat /tmp/fpc.log; exit 1)"),
        Language(id: "prolog", name: "Prolog (in Docker)", tool: "docker", file: "main.pl", run: "swipl -q main.pl", sample: ":- initialization(main).\nmain :- write('Hello from Prolog'), nl, halt.", image: "poly", setup: nil),
        Language(id: "commonlisp", name: "Common Lisp (in Docker)", tool: "docker", file: "main.lisp", run: "sbcl --script main.lisp", sample: "(format t \"Hello from Common Lisp~%\")", image: "poly", setup: nil),
        Language(id: "scheme", name: "Scheme (in Docker)", tool: "docker", file: "main.scm", run: "guile --no-auto-compile main.scm", sample: "(display \"Hello from Scheme\")\n(newline)", image: "poly", setup: nil),
        Language(id: "racket", name: "Racket (in Docker)", tool: "docker", file: "main.rkt", run: "racket main.rkt", sample: "#lang racket\n(displayln \"Hello from Racket\")", image: "poly", setup: nil),
        Language(id: "ocaml", name: "OCaml (in Docker)", tool: "docker", file: "main.ml", run: "ocaml main.ml", sample: "print_endline \"Hello from OCaml\"", image: "poly", setup: nil),
        Language(id: "erlang", name: "Erlang (in Docker)", tool: "docker", file: "main.erl", run: "escript /tmp/main.escript", sample: "main(_) ->\n    io:format(\"Hello from Erlang~n\").", image: "poly", setup: "(grep -q '^-module' main.erl && sed '/^-module/d; /^-export/d' main.erl || cat main.erl) > /tmp/body.erl && (echo '#!/usr/bin/env escript'; echo '%%! -noshell'; cat /tmp/body.erl) > /tmp/main.escript"),
        Language(id: "d", name: "D (in Docker)", tool: "docker", file: "main.d", run: "/tmp/main", sample: "import std.stdio;\n\nvoid main() {\n    writeln(\"Hello from D\");\n}", image: "poly", setup: "ldc2 -of=/tmp/main main.d"),
        Language(id: "zig", name: "Zig (in Docker)", tool: "docker", file: "main.zig", run: "/tmp/main", sample: "const std = @import(\"std\");\n\npub fn main() void {\n    std.debug.print(\"Hello from Zig\\n\", .{});\n}", image: "poly", setup: "zig build-exe -O ReleaseSafe main.zig -femit-bin=/tmp/main"),
        Language(id: "tcl", name: "Tcl (in Docker)", tool: "docker", file: "main.tcl", run: "tclsh main.tcl", sample: "puts \"Hello from Tcl\"", image: "poly", setup: nil),
        Language(id: "raku", name: "Raku (in Docker)", tool: "docker", file: "main.raku", run: "raku main.raku", sample: "say \"Hello from Raku\";", image: "poly", setup: nil),
        Language(id: "cobol", name: "COBOL (in Docker)", tool: "docker", file: "main.cob", run: "/tmp/main", sample: "IDENTIFICATION DIVISION.\nPROGRAM-ID. HELLO.\nPROCEDURE DIVISION.\n    DISPLAY \"Hello from COBOL\".\n    STOP RUN.", image: "poly", setup: "cobc -x -free -o /tmp/main main.cob 2>&1 || cobc -x -o /tmp/main main.cob"),
        Language(id: "fortran", name: "Fortran (in Docker)", tool: "docker", file: "main.f90", run: "/tmp/main", sample: "program hello\n  print *, \"Hello from Fortran\"\nend program hello", image: "gcc", setup: "gfortran -ffree-form -o /tmp/main main.f90"),
        Language(id: "julia", name: "Julia (in Docker)", tool: "docker", file: "main.jl", run: "julia main.jl", sample: "println(\"Hello from Julia\")", image: "julia", setup: nil),
        Language(id: "dart", name: "Dart (in Docker)", tool: "docker", file: "main.dart", run: "dart run main.dart", sample: "void main() {\n  print('Hello from Dart');\n}", image: "dart", setup: nil),
        Language(id: "crystal", name: "Crystal (in Docker)", tool: "docker", file: "main.cr", run: "crystal run main.cr", sample: "puts \"Hello from Crystal\"", image: "crystal", setup: nil),
        Language(id: "powershell", name: "PowerShell (in Docker)", tool: "docker", file: "main.ps1", run: "pwsh -NoLogo -NoProfile -File main.ps1", sample: "Write-Output \"Hello from PowerShell\"", image: "powershell", setup: nil),
        Language(id: "python2", name: "Python 2 (in Docker)", tool: "docker", file: "main.py", run: "python2 main.py", sample: "print \"Hello from Python 2\"", image: "python2", setup: nil),
    ]
    /// compiler's images that are on this Mac. Empty when Docker is not running.
    static func compilerImages() -> Set<String> {
        let r = Databases.docker(["images", "--format", "{{.Repository}}:{{.Tag}}"])
        guard r.code == 0 else { return [] }
        return Set(r.out.split(separator: "\n").map(String.init).filter { $0.range(of: "^compiler-[a-z0-9]+:latest$", options: .regularExpression) != nil }.map { String($0.dropFirst(9).dropLast(7)) })
    }
    /// The `docker run` arguments for one run of a language over a folder of code: no network, the code read-only
    /// and copied into the image's own working folder, removed when it ends.
    static func dockerArgs(_ l: Language, src: URL, name: String) -> [String] {
        let command = "cp -R /code/. /root/ && " + (l.setup.map { "{ \($0); } && \(l.run)" } ?? l.run)
        return ["run", "--rm", "--name", name, "--label", "coolimac=code", "--network", "none", "--memory", "\(min(Engine.memoryLimitMb, 2048))m", "--cpus", "2", "--pids-limit", "512",
                "--entrypoint", "sh", "-v", "\(src.realPath.path):/code:ro", "-w", "/root", "compiler-\(l.image ?? ""):latest", "-c", command]
    }
    static let available: [Language] = {
        let own = all.filter(usable)
        guard ProcessInfo.processInfo.environment["COOLIMAC_DOCKER_LANGUAGES"] != "0" else { return own }
        let here = compilerImages()
        return own + docker.filter { l in here.contains(l.image ?? "") && !own.contains { $0.id == l.id } }
    }()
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
            if l.image != nil {
                let r = Databases.docker(dockerArgs(l, src: src, name: "coolimac-code-" + String(id.suffix(16))))
                return (r.out, r.code)
            }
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
            if language.image != nil { runCodeInDocker(language, id: id, src: src); return }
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
    /// The same, for a language this Mac has no tool for: in compiler's Docker image for it, with the same time limit.
    private func runCodeInDocker(_ language: Language, id: String, src: URL) {
        let name = "coolimac-code-" + String(id.suffix(16))
        codeBusy = true
        codeContainer = name
        let limit = Engine.runSeconds
        let args = Languages.dockerArgs(language, src: src, name: name)
        Task.detached {
            let timer = DispatchWorkItem { _ = Databases.docker(["rm", "-f", name]); Task { @MainActor in self.codeOutput += "\nIt was stopped: it ran longer than \(Int(limit / 60)) minutes, the most one run may take.\n" } }
            DispatchQueue.global().asyncAfter(deadline: .now() + limit, execute: timer)
            let r = Databases.docker(args)
            timer.cancel()
            await MainActor.run {
                self.codeOutput += r.out
                self.codeBusy = false
                self.codeContainer = nil
                if r.code != 0 && !self.codeOutput.contains("It was stopped") { self.codeOutput += "\n[exit code \(r.code)]\n" }
                if self.codeOutput.isEmpty { self.codeOutput = "(it printed nothing)" }
            }
            Engine.removeFolder(of: id)
        }
    }
    func stopCode() {
        if let p = codeProcess { Engine.stop(p) }
        if let name = codeContainer { codeOutput += "\nStopped.\n"; Task.detached { _ = Databases.docker(["rm", "-f", name]) } }
    }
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
            Text("It runs once on this Mac inside the same seal, with a time and memory limit, in a folder that is removed afterwards. The languages are the ones this Mac has; those marked \"in Docker\" run in the Docker images your compiler project built, with no network.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                Picker("Language", selection: $language) {
                    ForEach(Languages.available) { l in Text(l.name).tag(Optional(l)) }
                }
                .frame(width: 240).accessibilityIdentifier("code-language")
                .onChange(of: language) { next in
                    // Changing the language swaps in its starter, unless the code has been changed from a starter.
                    if let next, (Languages.all + Languages.docker).contains(where: { $0.sample == code }) { code = next.sample }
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
