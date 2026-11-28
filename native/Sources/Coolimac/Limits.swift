// The limits a repository's programs run under, besides the seal: the same as the web app's (src/limits.ts),
// which explains each. Processor: a lower priority. Processes: a cap on how many at once. File size: a cap on one
// file. Disk and memory: measured every so often, and its programs stopped when over.
import Foundation

enum Limits {
    static let niceness = 10
    private static func number(_ name: String, _ fallback: Double, _ min: Double) -> Double {
        if let v = ProcessInfo.processInfo.environment[name].flatMap(Double.init), v >= min { return v }
        return fallback
    }
    static var diskMb: Int { Int(number("COOLIMAC_MAX_DISK_MB", 20_480, 1)) }
    static var fileMb: Int { Int(number("COOLIMAC_MAX_FILE_MB", 8_192, 1)) }
    static var processMargin: Int { Int(number("COOLIMAC_MAX_PROCESSES", 512, 8)) }
    static var checkSeconds: Double { number("COOLIMAC_LIMIT_CHECK_SECONDS", 15, 0.2) }

    /// The number of processes this account is running now.
    private static func processesNow() -> Int {
        let ps = Process()
        ps.executableURL = URL(fileURLWithPath: "/bin/ps")
        ps.arguments = ["-U", String(getuid()), "-o", "pid="]
        let pipe = Pipe(); ps.standardOutput = pipe; ps.standardError = FileHandle.nullDevice
        guard (try? ps.run()) != nil else { return 2000 }
        let text = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        ps.waitUntilExit()
        return text.split(separator: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }.count
    }
    /// What goes in front of a sealed command so its shell, and everything it starts, carry the process and file limits.
    static func prefix() -> String { "ulimit -u \(processesNow() + processMargin) 2>/dev/null; ulimit -f \(fileMb * 1024) 2>/dev/null; " }

    /// The size of a folder in megabytes, or nil.
    static func diskMbUsed(_ folder: URL) -> Int? {
        let du = Process()
        du.executableURL = URL(fileURLWithPath: "/usr/bin/du")
        du.arguments = ["-sk", folder.path]
        let pipe = Pipe(); du.standardOutput = pipe; du.standardError = FileHandle.nullDevice
        guard (try? du.run()) != nil else { return nil }
        let text = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        du.waitUntilExit()
        return text.split(separator: "\t").first.flatMap { Int($0) }.map { $0 / 1024 }
    }

    /// Measures a running program's folder and memory every few seconds, off the main thread, and stops it (saying why
    /// in its output) when either is over its limit. Stops measuring when the program ends.
    static func guardRun(_ process: Process, folder: URL, say: @escaping (String) -> Void) {
        DispatchQueue.global(qos: .utility).async {
            while process.isRunning {
                Thread.sleep(forTimeInterval: checkSeconds)
                guard process.isRunning else { return }
                let mem = Engine.memoryMb(process)
                var why: String?
                if mem > Engine.memoryLimitMb { why = "it was using \(mem) MB of memory, more than the \(Engine.memoryLimitMb) MB one trial may use." }
                else if let mb = diskMbUsed(folder), mb > diskMb { why = "its folder grew to \(mb) MB, more than the \(diskMb) MB one trial may use." }
                if let why {
                    say("\nCoolimac stopped it: \(why)\n")
                    Engine.stop(process)
                    return
                }
            }
        }
    }
}
