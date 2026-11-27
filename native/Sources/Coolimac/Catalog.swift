// Two things taken from GitTube, the same as the web app's src/catalog.ts. The catalog: every repository that has
// been tried is remembered, with what it turned out to be and how its last try ended, so it can be tried again
// without finding its address. And videos: the YouTube videos a repository's own README points to, each checked
// with YouTube's oEmbed address (no key needed) so only ones that exist and can be played are listed.
import Foundation

struct Video: Codable, Hashable {
    let id: String
    let title: String
    let author: String
    var short: Bool? = nil
    /// How it was found: "readme", "search" or "channel" (the project's own channel).
    var from: String? = nil
}

struct CatalogEntry: Codable, Identifiable {
    var id: String { "\(repo)\n\(directory)" }
    var address: String
    var repo: String
    var directory: String
    var why: String
    var licence: String?
    var lastState: String
    var times: Int
    var triedAt: Date
    var videos: [Video]
    /// The person's own notes on its videos, by video id (GitTube's video notes).
    var notes: [String: String]? = nil
}

enum Catalog {
    static var file: URL { Engine.trialsRoot.deletingLastPathComponent().appendingPathComponent("catalog.json") }

    /// Whether a video is made for another system than the Mac: its title names Windows, Linux, Android or the like
    /// and does not name the Mac. "No Linux needed" does not count as naming Linux. (The same rule as the web
    /// app's `forOtherSystem`. This app is for the Mac only, so such videos are never shown and there is no setting.)
    static func forOtherSystem(_ title: String) -> Bool {
        let said = title.replacingOccurrences(of: "\\b(?:no|without|not)\\b(?:\\s+[\\w.]+){0,3}", with: " ", options: [.regularExpression, .caseInsensitive])
        let other = "\\b(windows|win ?1[01]|win32|win64|powershell|wsl2?|linux|ubuntu|debian|fedora|centos|arch linux|linux mint|raspberry pi|raspbian|android|termux|chromebook|proxmox|synology|unraid|truenas|steam deck)\\b|\\.exe\\b"
        let mac = "\\b(mac|macos|mac os|osx|os x|macbook|apple silicon|homebrew|brew)\\b"
        return said.range(of: other, options: [.regularExpression, .caseInsensitive]) != nil && title.range(of: mac, options: [.regularExpression, .caseInsensitive]) == nil
    }

    static func load() -> [CatalogEntry] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        var entries = (try? decoder.decode([CatalogEntry].self, from: data)) ?? []
        // Videos kept before the Mac-only rule are dropped as the catalog is read.
        for i in entries.indices { entries[i].videos.removeAll { forOtherSystem($0.title) } }
        return entries
    }

    static func save(_ entries: [CatalogEntry]) {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted]
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? encoder.encode(entries) { try? data.write(to: file, options: .atomic) }
    }

    /// The YouTube video ids a repository's own README files name, in the order they appear.
    static func videoIds(_ dir: URL) -> [String] {
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0.range(of: "^readme(\\.[a-z-]+)?(\\.md|\\.rst|\\.txt)?$", options: [.regularExpression, .caseInsensitive]) != nil }.sorted().prefix(4)
        guard let re = try? NSRegularExpression(pattern: "(?:youtube\\.com/(?:watch\\?(?:[^\\s\"')>]*&)?v=|embed/|shorts/|live/)|youtu\\.be/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])") else { return [] }
        var ids: [String] = []
        for name in names {
            guard let text = try? String(contentsOf: dir.appendingPathComponent(name), encoding: .utf8) else { continue }
            let part = String(text.prefix(600_000))
            for m in re.matches(in: part, range: NSRange(part.startIndex..., in: part)) {
                if let r = Range(m.range(at: 1), in: part), !ids.contains(String(part[r])) { ids.append(String(part[r])) }
            }
        }
        return Array(ids.prefix(8))
    }

    // MARK: videos about a repository, found by searching YouTube (the same rules as src/catalog.ts)

    struct SearchVideo { let id: String; let title: String; let channel: String; let snippet: String; let short: Bool; var channelId: String? = nil }

    private static func text(_ o: Any?) -> String {
        guard let t = o as? [String: Any] else { return "" }
        if let simple = t["simpleText"] as? String { return simple }
        return ((t["runs"] as? [[String: Any]]) ?? []).map { $0["text"] as? String ?? "" }.joined()
    }

    /// The videos in a YouTube results page, from the data it starts with (`ytInitialData`), in its order.
    static func parseSearch(_ html: String) -> [SearchVideo] {
        guard let start = html.range(of: "var ytInitialData = "), let end = html.range(of: ";</script>", range: start.upperBound..<html.endIndex),
              let root = try? JSONSerialization.jsonObject(with: Data(html[start.upperBound..<end.lowerBound].utf8)) else { return [] }
        var out: [SearchVideo] = []
        func walk(_ o: Any) {
            if let list = o as? [Any] { list.forEach(walk); return }
            guard let dict = o as? [String: Any] else { return }
            if let v = dict["videoRenderer"] as? [String: Any], let id = v["videoId"] as? String, id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil {
                let snippets = v["detailedMetadataSnippets"] as? [[String: Any]]
                let owner = ((((v["ownerText"] ?? v["longBylineText"]) as? [String: Any])?["runs"] as? [[String: Any]])?.first?["navigationEndpoint"] as? [String: Any]).flatMap { ($0["browseEndpoint"] as? [String: Any])?["browseId"] as? String }
                let channelId = owner.flatMap { $0.range(of: "^UC[A-Za-z0-9_-]{22}$", options: .regularExpression) != nil ? $0 : nil }
                out.append(SearchVideo(id: id, title: text(v["title"]), channel: text(v["ownerText"] ?? v["longBylineText"]), snippet: text(snippets?.first?["snippetText"] ?? v["descriptionSnippet"]), short: (v["navigationEndpoint"] as? [String: Any])?["reelWatchEndpoint"] != nil, channelId: channelId))
                return
            }
            // A Short, as the results page lists them now (checked on the page itself on 2026-11-28).
            if let short = dict["shortsLockupViewModel"] as? [String: Any],
               let id = (((short["onTap"] as? [String: Any])?["innertubeCommand"] as? [String: Any])?["reelWatchEndpoint"] as? [String: Any])?["videoId"] as? String,
               id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil {
                let overlay = ((short["overlayMetadata"] as? [String: Any])?["primaryText"] as? [String: Any])?["content"] as? String
                let spoken = (short["accessibilityText"] as? String ?? "").replacingOccurrences(of: ",[^,]*- play Short$", with: "", options: .regularExpression)
                out.append(SearchVideo(id: id, title: overlay ?? spoken, channel: "", snippet: "", short: true, channelId: nil))
                return
            }
            dict.values.forEach(walk)
        }
        walk(root)
        return out
    }

    private static func letters(_ s: String) -> String { s.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "", options: .regularExpression) }
    private static func spacedWords(_ s: String) -> String { s.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression) }
    private static let common = Set("the and for with your you that this from into are was its any all not can use using app apps open source based built tool tools new one more like make run runs web code free simple fast easy project".split(separator: " ").map(String.init))
    private static func words(_ s: String) -> [String] { spacedWords(s).split(separator: " ").map(String.init).filter { $0.count >= 3 && !common.contains($0) } }
    /// A name nobody would write by chance: a dot in it, or a word of five letters or more mixing case or digits.
    private static func madeUpName(_ name: String) -> Bool {
        name.contains(".") || name.components(separatedBy: CharacterSet(charactersIn: "-_ ")).contains { $0.count >= 5 && $0.range(of: "[a-z][A-Z]|[A-Za-z]\\d|\\d[A-Za-z]", options: .regularExpression) != nil }
    }

    /// Whether a search result is about a repository: its title or description names it as a word. A name of plain
    /// words must also come with its owner, GitHub, its own channel or two words of its description.
    static func aboutRepo(_ v: SearchVideo, owner: String, name: String, description: String?) -> Bool {
        let hay = "\(v.title) \(v.snippet)"
        let spaced = " \(spacedWords(hay)) "
        let plain = spacedWords(name).trimmingCharacters(in: .whitespaces)
        if letters(name).count < 3 { return false }
        let named = spaced.contains(" \(plain) ") || (plain.contains(" ") && letters(hay).contains(letters(name)))
        if !named { return false }
        if madeUpName(name) { return true }
        let own = letters(owner).count >= 4 && (letters(v.channel).contains(letters(owner)) || letters(hay).contains(letters(owner)))
        if own || spaced.contains(" github ") { return true }
        let context = Set(words(description ?? "").prefix(12).filter { $0 != letters(name) })
        return context.filter { spaced.contains(" \($0) ") || spaced.contains(" \($0)s ") }.count >= 2
    }

    /// Whether a channel is the project's own: its name holds the repository's owner, or its name when that is made up.
    static func officialChannel(_ channel: String, owner: String, name: String) -> Bool {
        let ch = letters(channel)
        return !ch.isEmpty && ([owner] + (madeUpName(name) ? [name] : [])).contains { letters($0).count >= 4 && ch.contains(letters($0)) }
    }

    private static func page(_ url: URL, timeout: TimeInterval) async -> String? {
        var request = URLRequest(url: url)
        request.timeoutInterval = timeout
        request.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
        request.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
        // Skips the cookie-consent page YouTube shows some regions in place of the results.
        request.setValue("SOCS=CAI; CONSENT=YES+1", forHTTPHeaderField: "Cookie")
        guard let (data, response) = try? await URLSession.shared.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// YouTube's results for a repository's name, kept only where the result is about it: videos, a few Shorts, and
    /// (when one of the results comes from the project's own channel) that channel's newest uploads from its feed.
    static func searchVideos(owner: String, name: String, description: String?) async -> [(id: String, short: Bool, from: String)] {
        var parts = URLComponents(string: "https://www.youtube.com/results")!
        parts.queryItems = [URLQueryItem(name: "search_query", value: "\(name) \(owner) github"), URLQueryItem(name: "hl", value: "en"), URLQueryItem(name: "gl", value: "US")]
        guard let url = parts.url, let html = await page(url, timeout: 20) else { return [] }
        let all = parseSearch(html)
        // A Short carries only a title, so the repository's description words do not count towards it: its title
        // must name the repository together with its owner or GitHub, or the name must be one nobody writes by chance.
        let about = all.filter { aboutRepo($0, owner: owner, name: name, description: $0.short ? nil : description) }
        var found: [(id: String, short: Bool, from: String)] = (Array(about.filter { !$0.short }.prefix(6)) + Array(about.filter { $0.short }.prefix(3))).map { ($0.id, $0.short, "search") }
        if let own = all.first(where: { $0.channelId != nil && officialChannel($0.channel, owner: owner, name: name) })?.channelId,
           let feedURL = URL(string: "https://www.youtube.com/feeds/videos.xml?channel_id=\(own)"), let feed = await page(feedURL, timeout: 15),
           let re = try? NSRegularExpression(pattern: "<yt:videoId>([A-Za-z0-9_-]{11})</yt:videoId>") {
            for m in re.matches(in: feed, range: NSRange(feed.startIndex..., in: feed)).prefix(4) {
                if let r = Range(m.range(at: 1), in: feed), !found.contains(where: { $0.id == String(feed[r]) }) { found.append((String(feed[r]), false, "channel")) }
            }
        }
        return found
    }

    /// The AI judge, as GitTube asks Claude Code: which of the found videos are really about this repository. Off
    /// unless switched on in the Videos window, because each use spends the owner's Claude usage. Videos the README
    /// names are never asked about. If Claude cannot be asked, the list is kept as the rules left it.
    static func aiJudge(owner: String, name: String, description: String?, _ videos: [Video]) -> [Video] {
        let asked = videos.filter { $0.from != "readme" }
        guard !asked.isEmpty, let claude = Engine.toolPath("claude") else { return videos }
        let schema = "{\"type\":\"object\",\"properties\":{\"about\":{\"type\":\"array\",\"items\":{\"type\":\"string\"}}},\"required\":[\"about\"]}"
        let lines = asked.map { "\($0.id) | \($0.title) | channel: \($0.author)\($0.short == true ? " | a Short" : "")" }.joined(separator: "\n")
        let prompt = "A GitHub repository: \(owner)/\(name). Its description: \(description ?? "(none)").\n\nThese YouTube videos were found by searching for its name. Say which of them are about THIS repository or the software it holds, and not about something else that merely shares its name or subject. Answer only with their ids.\n\n\(lines)"
        let folder = Catalog.file.deletingLastPathComponent().appendingPathComponent("judge", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let process = Process()
        process.executableURL = URL(fileURLWithPath: claude)
        process.arguments = ["-p", "--output-format", "json", "--json-schema", schema, "--tools", "", "--setting-sources", "user", "--no-session-persistence"]
        process.currentDirectoryURL = folder
        let input = Pipe(), output = Pipe()
        process.standardInput = input; process.standardOutput = output; process.standardError = Pipe()
        guard (try? process.run()) != nil else { return videos }
        input.fileHandleForWriting.write(Data(prompt.utf8)); try? input.fileHandleForWriting.close()
        let watchdog = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 180, execute: watchdog)
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit(); watchdog.cancel()
        guard process.terminationStatus == 0, let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any], answer["is_error"] as? Bool != true,
              let about = (answer["structured_output"] as? [String: Any])?["about"] as? [String] else { return videos }
        return videos.filter { $0.from == "readme" || about.contains($0.id) }
    }

    /// The videos that exist and can be played, with their real titles, as YouTube's oEmbed answers: the ones the
    /// README names, then the ones the search and the project's own channel gave.
    static func findVideos(_ dir: URL, owner: String? = nil, name: String? = nil, description: String? = nil) async -> [Video] {
        var found: [Video] = []
        var wanted: [(id: String, short: Bool, from: String)] = videoIds(dir).map { ($0, false, "readme") }
        if let owner, let name { for f in await searchVideos(owner: owner, name: name, description: description) where !wanted.contains(where: { $0.id == f.id }) { wanted.append(f) } }
        for (id, short, from) in wanted.prefix(16) {
            var parts = URLComponents(string: "https://www.youtube.com/oembed")!
            parts.queryItems = [URLQueryItem(name: "url", value: "https://www.youtube.com/watch?v=\(id)"), URLQueryItem(name: "format", value: "json")]
            guard let url = parts.url else { continue }
            var request = URLRequest(url: url)
            request.timeoutInterval = 8
            guard let (data, response) = try? await URLSession.shared.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let title = json["title"] as? String else { continue }
            if forOtherSystem(title) { continue }  // made for another system than the Mac
            found.append(Video(id: id, title: title, author: json["author_name"] as? String ?? "", short: short ? true : nil, from: from))
        }
        if let owner, let name, UserDefaults.standard.bool(forKey: "aiJudge") { return aiJudge(owner: owner, name: name, description: description, found) }
        return found
    }
}

// MARK: the videos page: every video of every repository tried, and a few picked for today (GitTube's feeds and
// daily picks, by rule instead of by an AI judge; the same rules as the web app's src/catalog.ts)

struct FeedVideo: Identifiable, Hashable {
    var id: String { video.id }
    let video: Video
    let repo: String
    let directory: String
}

enum Picks {
    static let videos = 10, shorts = 8, perRepo = 3, avoidDays = 30
    private static var file: URL { Catalog.file.deletingLastPathComponent().appendingPathComponent("picks.json") }
    static func dayKey(_ date: Date = Date()) -> String {
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }

    /// Every video of every repository in the catalog, newest-tried repository first.
    static func feed(_ catalog: [CatalogEntry]) -> [FeedVideo] {
        catalog.flatMap { e in e.videos.map { FeedVideo(video: $0, repo: e.repo, directory: e.directory) } }
    }

    /// Today's picks, chosen once per day and then kept for that day: up to ten videos and eight Shorts, at most
    /// three from one repository, leaving out what was picked in the last thirty days unless nothing else is left.
    static func today(_ catalog: [CatalogEntry], day: String = dayKey()) -> [FeedVideo] {
        var kept = ((try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode([String: [String]].self, from: $0) }) ?? [:]
        let all = feed(catalog)
        if kept[day] == nil {
            let cutoff = dayKey(Date().addingTimeInterval(-Double(avoidDays) * 86400))
            let recent = Set(kept.filter { $0.key >= cutoff && $0.key < day }.flatMap { $0.value })
            func choose(_ pool: [FeedVideo], _ count: Int) -> [String] {
                var out: [String] = []
                var per: [String: Int] = [:]
                var repos: [String] = []
                for v in pool where !repos.contains(v.repo) { repos.append(v.repo) }
                // Repositories take turns, so one with many videos does not fill the day.
                for fresh in [true, false] {
                    for _ in 0..<perRepo where out.count < count {
                        for repo in repos where out.count < count && (per[repo] ?? 0) < perRepo {
                            if let next = pool.first(where: { $0.repo == repo && !out.contains($0.id) && (fresh ? !recent.contains($0.id) : true) }) { out.append(next.id); per[repo, default: 0] += 1 }
                        }
                    }
                }
                return out
            }
            let picked = choose(all.filter { $0.video.short != true }, videos) + choose(all.filter { $0.video.short == true }, shorts)
            if !picked.isEmpty { kept[day] = picked; if let data = try? JSONEncoder().encode(kept) { try? data.write(to: file, options: .atomic) } }
            return picked.compactMap { id in all.first { $0.id == id } }
        }
        return (kept[day] ?? []).compactMap { id in all.first { $0.id == id } }
    }
}
