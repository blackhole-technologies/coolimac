// The way out for a sealed program: a small proxy on this Mac's loopback. The seal refuses every outgoing
// connection except to this proxy, and the proxy passes a connection on only when the name it is asked for
// resolves to public internet addresses (never this Mac, never the home network, never a private or reserved
// range), and only to web ports. The same rules as src/egress.ts and src/relay.ts in the web app.
import Foundation
import Network

enum Egress {
    private static var listener: NWListener?
    private static let queue = DispatchQueue(label: "coolimac.egress", attributes: .concurrent)
    private(set) static var port: Int = 0

    // Each trial is given a door of its own: its own port, and its own record of every name it asked for and
    // whether that was while it was being installed or while it ran. The record is what lets where a program
    // really connects be set against where the reading of its code said it would (src/reader/watch.ts judges it,
    // asked through Guard). The shared door above stays for what is not a trial ("Write code", the checks).
    private static let lock = NSLock()
    private static var doors: [String: (listener: NWListener, port: Int)] = [:]
    private static var records: [String: [[String: Any]]] = [:]
    private static var running: Set<String> = []
    // Each trial's space is built for its setup (src/setup.ts, asked through Guard.setup): its door lets through only
    // the names its setup names, while it installs and while it runs. A name not among them is held back.
    private static var allowed: [String: [String]] = [:]

    /// Builds a trial's space: the names its door lets through from now on (`*.` for any name under one).
    static func build(_ key: String, names: [String]) { lock.lock(); allowed[key] = names.map { $0.lowercased() }; lock.unlock() }
    /// Whether a trial's door holds a name back: it has been built for a setup that does not name it.
    static func holds(_ key: String, _ host: String) -> Bool {
        lock.lock(); let names = allowed[key]; lock.unlock()
        guard let names, !key.isEmpty else { return false }
        let h = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        return !names.contains { p in p.hasPrefix("*.") ? h == String(p.dropFirst(2)) || h.hasSuffix(String(p.dropFirst(1))) : h == p }
    }

    /// A trial's own door: started on first asking, the same port afterwards. `key` is the trial's folder.
    static func start(for key: String) throws -> Int {
        lock.lock(); let have = doors[key]?.port; lock.unlock()
        if let have { return have }
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        params.allowLocalEndpointReuse = true
        let l = try NWListener(using: params)
        let ready = DispatchSemaphore(value: 0)
        l.stateUpdateHandler = { state in
            switch state {
            case .ready, .failed, .cancelled: ready.signal()
            default: break
            }
        }
        l.newConnectionHandler = { client in handle(client, key) }
        l.start(queue: queue)
        _ = ready.wait(timeout: .now() + 5)
        guard let p = l.port?.rawValue, p != 0 else { throw EngineError.message("The proxy could not start.") }
        lock.lock(); doors[key] = (l, Int(p)); lock.unlock()
        return Int(p)
    }
    /// Says whether a trial is being installed or is running now, so each name it asks for is recorded against that.
    static func phase(_ key: String, running isRunning: Bool) { lock.lock(); if isRunning { running.insert(key) } else { running.remove(key) }; lock.unlock() }
    /// Every name a trial's door was asked for, oldest first: host, ok, reason, phase.
    static func asked(_ key: String) -> [[String: Any]] { lock.lock(); defer { lock.unlock() }; return records[key] ?? [] }
    /// Closes one trial's door and forgets its record.
    static func close(_ key: String) { lock.lock(); let d = doors.removeValue(forKey: key); records[key] = nil; allowed[key] = nil; running.remove(key); lock.unlock(); d?.listener.cancel() }
    private static func note(_ key: String, _ host: String, _ reason: String?) {
        guard !key.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        var list = records[key] ?? []
        list.append(["host": host.lowercased(), "ok": reason == nil, "reason": reason ?? NSNull(), "phase": running.contains(key) ? "run" : "install", "t": Date().timeIntervalSince1970])
        if list.count > 400 { list.removeFirst(list.count - 400) }
        records[key] = list
    }
    /// The name in `host:port` or `[address]:port`, without the port.
    private static func nameOnly(_ hostPort: String) -> String {
        if hostPort.hasPrefix("["), let end = hostPort.firstIndex(of: "]") { return String(hostPort[hostPort.index(after: hostPort.startIndex)..<end]) }
        if let colon = hostPort.lastIndex(of: ":"), Int(hostPort[hostPort.index(after: colon)...]) != nil { return String(hostPort[..<colon]) }
        return hostPort
    }

    /// Starts the proxy on 127.0.0.1 on a port the Mac chooses, and returns the port. Calling again returns the same port.
    static func start() throws -> Int {
        if port != 0 { return port }
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        params.allowLocalEndpointReuse = true
        let l = try NWListener(using: params)
        let ready = DispatchSemaphore(value: 0)
        l.stateUpdateHandler = { state in
            switch state {
            case .ready, .failed, .cancelled: ready.signal()
            default: break
            }
        }
        l.newConnectionHandler = { client in handle(client) }
        l.start(queue: queue)
        _ = ready.wait(timeout: .now() + 5)
        guard let p = l.port?.rawValue, p != 0 else { throw EngineError.message("The proxy could not start.") }
        listener = l
        port = Int(p)
        return port
    }

    static func stop() {
        listener?.cancel(); listener = nil; port = 0
        lock.lock(); let all = doors; doors = [:]; records = [:]; allowed = [:]; running = []; lock.unlock()
        for d in all.values { d.listener.cancel() }
    }

    // MARK: policy

    /// True only for an address on the public internet.
    static func isPublic(_ ip: String) -> Bool {
        var v4 = in_addr()
        if inet_pton(AF_INET, ip, &v4) == 1 {
            let n = UInt32(bigEndian: v4.s_addr)
            let refused: [(UInt32, UInt32)] = [
                (0x0000_0000, 8), (0x0A00_0000, 8), (0x6440_0000, 10), (0x7F00_0000, 8), (0xA9FE_0000, 16), (0xAC10_0000, 12),
                (0xC000_0000, 24), (0xC000_0200, 24), (0xC058_6300, 24), (0xC0A8_0000, 16), (0xC612_0000, 15),
                (0xC633_6400, 24), (0xCB00_7100, 24), (0xE000_0000, 4), (0xF000_0000, 4),
            ]
            return !refused.contains { base, bits in (n >> (32 - bits)) == (base >> (32 - bits)) }
        }
        var v6 = in6_addr()
        if inet_pton(AF_INET6, ip, &v6) == 1 {
            let b = withUnsafeBytes(of: &v6) { Array($0) }
            if b[0..<10].allSatisfy({ $0 == 0 }) && b[10] == 0xff && b[11] == 0xff { return isPublic("\(b[12]).\(b[13]).\(b[14]).\(b[15])") }
            if (b[0] & 0xE0) != 0x20 { return false }                      // only global unicast 2000::/3
            if b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8 { return false }  // documentation
            if b[0] == 0x20 && b[1] == 0x02 { return false }               // 6to4 (can wrap a private v4)
            return true
        }
        return false
    }

    /// Resolves `host` and returns a public address for it, or the reason it is refused.
    // A package tool can open hundreds of connections at once, and the Mac's name lookups then fail for a moment.
    // A name just looked up is remembered for a minute, and a failed lookup is tried twice more before the name is
    // said not to resolve.
    private static let lookedLock = NSLock()
    private static var looked: [String: (at: Date, address: String)] = [:]
    static func publicAddress(of host: String) -> Result<String, EngineError> {
        let name = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        lookedLock.lock(); let kept = looked[name]; lookedLock.unlock()
        if let kept, Date().timeIntervalSince(kept.at) < 60 { return .success(kept.address) }
        var result = lookUp(name)
        for attempt in 1...2 {
            guard case .failure(let e) = result, e.localizedDescription.contains("does not resolve") else { break }
            usleep(useconds_t(200_000 * attempt))
            result = lookUp(name)
        }
        if case .success(let address) = result { lookedLock.lock(); looked[name] = (Date(), address); lookedLock.unlock() }
        return result
    }
    private static func lookUp(_ name: String) -> Result<String, EngineError> {
        var probe4 = in_addr(); var probe6 = in6_addr()
        if inet_pton(AF_INET, name, &probe4) == 1 || inet_pton(AF_INET6, name, &probe6) == 1 {
            return isPublic(name) ? .success(name) : .failure(.message("not a public address"))
        }
        guard name.contains("."), name.count <= 253, name.unicodeScalars.allSatisfy({ $0.isASCII && (CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "." || $0 == "_") }) else {
            return .failure(.message("not a public host name"))
        }
        var hints = addrinfo(); hints.ai_socktype = SOCK_STREAM
        var list: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(name, nil, &hints, &list) == 0, let first = list else { return .failure(.message("name does not resolve")) }
        defer { freeaddrinfo(list) }
        var addresses: [String] = []
        var p: UnsafeMutablePointer<addrinfo>? = first
        while let info = p {
            var buf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(info.pointee.ai_addr, info.pointee.ai_addrlen, &buf, socklen_t(buf.count), nil, 0, NI_NUMERICHOST) == 0 { addresses.append(String(cString: buf)) }
            p = info.pointee.ai_next
        }
        guard !addresses.isEmpty else { return .failure(.message("name does not resolve")) }
        // Every address must be public: a name that also points at a private address is refused outright.
        guard addresses.allSatisfy(isPublic) else { return .failure(.message("resolves to a private or reserved address")) }
        return .success(addresses.first { $0.contains(".") } ?? addresses[0])
    }

    private static func target(_ hostPort: String, defaultPort: Int) -> Result<(String, Int), EngineError> {
        var host = hostPort; var port = defaultPort
        if host.hasPrefix("["), let end = host.firstIndex(of: "]") {
            let rest = host[host.index(after: end)...]
            if rest.hasPrefix(":"), let p = Int(rest.dropFirst()) { port = p }
            host = String(host[host.index(after: host.startIndex)..<end])
        } else if let colon = host.lastIndex(of: ":"), let p = Int(host[host.index(after: colon)...]) {
            port = p; host = String(host[..<colon])
        }
        guard port == 80 || port == 443 else { return .failure(.message("port \(port) is not a web port")) }
        return publicAddress(of: host).map { ($0, port) }
    }

    // MARK: connections

    private static func handle(_ client: NWConnection, _ key: String = "") {
        client.start(queue: queue)
        readHead(client, Data(), key)
    }

    private static func readHead(_ client: NWConnection, _ soFar: Data, _ key: String) {
        client.receive(minimumIncompleteLength: 1, maximumLength: 16384) { data, _, done, error in
            var head = soFar
            if let data { head.append(data) }
            if let end = head.range(of: Data("\r\n\r\n".utf8)) {
                route(client, head: head, headEnd: end.upperBound, key: key)
            } else if done || error != nil || head.count > 65536 {
                client.cancel()
            } else {
                readHead(client, head, key)
            }
        }
    }

    private static func refuse(_ client: NWConnection, _ reason: String) {
        let body = "HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\nRefused: \(reason)"
        client.send(content: Data(body.utf8), completion: .contentProcessed { _ in client.cancel() })
    }

    private static func route(_ client: NWConnection, head: Data, headEnd: Data.Index, key: String) {
        guard let text = String(data: head[..<headEnd], encoding: .isoLatin1) else { client.cancel(); return }
        var lines = text.components(separatedBy: "\r\n")
        let parts = lines.removeFirst().split(separator: " ").map(String.init)
        guard parts.count == 3 else { client.cancel(); return }
        let rest = head[headEnd...]
        if parts[0].uppercased() == "CONNECT" {
            if holds(key, nameOnly(parts[1])) { note(key, nameOnly(parts[1]), Self.held); refuse(client, Self.held); return }
            switch target(parts[1], defaultPort: 443) {
            case .failure(let e): note(key, nameOnly(parts[1]), e.localizedDescription); refuse(client, e.localizedDescription)
            case .success(let (address, port)):
                note(key, nameOnly(parts[1]), nil)
                let upstream = open(address, port)
                upstream.stateUpdateHandler = { state in
                    switch state {
                    case .ready:
                        client.send(content: Data("HTTP/1.1 200 Connection Established\r\n\r\n".utf8), completion: .contentProcessed { _ in })
                        if !rest.isEmpty { upstream.send(content: rest, completion: .contentProcessed { _ in }) }
                        pipe(client, upstream); pipe(upstream, client)
                    case .failed, .cancelled: client.cancel()
                    default: break
                    }
                }
                upstream.start(queue: queue)
            }
            return
        }
        // A plain http:// request sent through the proxy.
        guard let url = URL(string: parts[1]), url.scheme == "http", let host = url.host else { client.cancel(); return }
        if holds(key, host) { note(key, host, Self.held); refuse(client, Self.held); return }
        switch target(url.port.map { "\(host):\($0)" } ?? host, defaultPort: 80) {
        case .failure(let e): note(key, host, e.localizedDescription); refuse(client, e.localizedDescription)
        case .success(let (address, port)):
            note(key, host, nil)
            let path = (url.path.isEmpty ? "/" : url.path) + (url.query.map { "?\($0)" } ?? "")
            let headers = lines.filter { !$0.isEmpty && !$0.lowercased().hasPrefix("proxy-") && !$0.lowercased().hasPrefix("connection:") }
            let request = "\(parts[0]) \(path) HTTP/1.1\r\n" + headers.joined(separator: "\r\n") + "\r\nconnection: close\r\n\r\n"
            let upstream = open(address, port)
            upstream.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    upstream.send(content: Data(request.utf8) + rest, completion: .contentProcessed { _ in })
                    pipe(client, upstream); pipe(upstream, client)
                case .failed, .cancelled: client.cancel()
                default: break
                }
            }
            upstream.start(queue: queue)
        }
    }

    /// The reason a name is held back, the same words as the web app's (src/egress.ts).
    static let held = "held: its setup does not name this"

    private static func open(_ address: String, _ port: Int) -> NWConnection {
        NWConnection(host: NWEndpoint.Host(address), port: NWEndpoint.Port(rawValue: UInt16(port))!, using: .tcp)
    }

    private static func pipe(_ from: NWConnection, _ to: NWConnection) {
        from.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, done, error in
            if let data, !data.isEmpty {
                to.send(content: data, completion: .contentProcessed { sendError in
                    if sendError != nil { from.cancel(); to.cancel() } else if !done && error == nil { pipe(from, to) }
                })
            }
            if done || error != nil {
                to.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in })
                if error != nil { from.cancel(); to.cancel() }
            }
        }
    }
}
