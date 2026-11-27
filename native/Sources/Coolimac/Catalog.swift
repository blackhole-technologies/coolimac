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

    /// The videos among them that exist and can be played, with their real titles, as YouTube's oEmbed answers.
    static func findVideos(_ dir: URL) async -> [Video] {
        var found: [Video] = []
        for id in videoIds(dir) {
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
