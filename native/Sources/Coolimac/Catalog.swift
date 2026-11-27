// Two things taken from GitTube, the same as the web app's src/catalog.ts. The catalog: every repository that has
// been tried is remembered, with what it turned out to be and how its last try ended, so it can be tried again
// without finding its address. And videos: the YouTube videos a repository's own README points to, each checked
// with YouTube's oEmbed address (no key needed) so only ones that exist and can be played are listed.
import Foundation

struct Video: Codable, Hashable {
    let id: String
    let title: String
    let author: String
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
}

enum Catalog {
    static var file: URL { Engine.trialsRoot.deletingLastPathComponent().appendingPathComponent("catalog.json") }

    static func load() -> [CatalogEntry] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return (try? decoder.decode([CatalogEntry].self, from: data)) ?? []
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

    struct SearchVideo { let id: String; let title: String; let channel: String; let snippet: String; let short: Bool }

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
                out.append(SearchVideo(id: id, title: text(v["title"]), channel: text(v["ownerText"] ?? v["longBylineText"]), snippet: text(snippets?.first?["snippetText"] ?? v["descriptionSnippet"]), short: (v["navigationEndpoint"] as? [String: Any])?["reelWatchEndpoint"] != nil))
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

    /// YouTube's results for a repository's name, kept only where the result is about it. Shorts are left out.
    static func searchVideos(owner: String, name: String, description: String?) async -> [String] {
        var parts = URLComponents(string: "https://www.youtube.com/results")!
        parts.queryItems = [URLQueryItem(name: "search_query", value: "\(name) \(owner) github"), URLQueryItem(name: "hl", value: "en"), URLQueryItem(name: "gl", value: "US")]
        guard let url = parts.url else { return [] }
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        request.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
        request.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
        // Skips the cookie-consent page YouTube shows some regions in place of the results.
        request.setValue("SOCS=CAI; CONSENT=YES+1", forHTTPHeaderField: "Cookie")
        guard let (data, response) = try? await URLSession.shared.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200, let html = String(data: data, encoding: .utf8) else { return [] }
        return Array(parseSearch(html).filter { !$0.short && aboutRepo($0, owner: owner, name: name, description: description) }.map(\.id).prefix(6))
    }

    /// The videos that exist and can be played, with their real titles, as YouTube's oEmbed answers: the ones the
    /// README names, then the ones the search found.
    static func findVideos(_ dir: URL, owner: String? = nil, name: String? = nil, description: String? = nil) async -> [Video] {
        var found: [Video] = []
        var ids = videoIds(dir)
        if let owner, let name { for id in await searchVideos(owner: owner, name: name, description: description) where !ids.contains(id) { ids.append(id) } }
        for id in ids.prefix(10) {
            var parts = URLComponents(string: "https://www.youtube.com/oembed")!
            parts.queryItems = [URLQueryItem(name: "url", value: "https://www.youtube.com/watch?v=\(id)"), URLQueryItem(name: "format", value: "json")]
            guard let url = parts.url else { continue }
            var request = URLRequest(url: url)
            request.timeoutInterval = 8
            guard let (data, response) = try? await URLSession.shared.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let title = json["title"] as? String else { continue }
            found.append(Video(id: id, title: title, author: json["author_name"] as? String ?? ""))
        }
        return found
    }
}
