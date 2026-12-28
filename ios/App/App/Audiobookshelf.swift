import Foundation

struct BookLibrary: Codable, Equatable {
    let id: String
    let name: String
    let mediaType: String
}

/// Only this projection and thumbnail bytes cross the bridge.
struct BookShelf: Codable {
    var library: String?
    var books: [CatalogBook] = []
    var problem: BookProblem?
}

private struct Login: Decodable {
    struct User: Decodable {
        let id: String?
        let accessToken: String
        let refreshToken: String
    }
    let user: User
}

private struct Connection: Codable {
    let owner: String
    var cache = UUID()
    let address: BookOrigin
    let listener: String?
    let library: BookLibrary
    var refreshToken: String
}

/// One owner of all book requests and persistent state, including across page replacement.
actor Audiobookshelf {
    private var owner: String?
    private let folder: (String) -> URL
    private let read: (String) throws -> String?
    private let write: (String, String) throws -> Void
    private let transport: () -> BookTransport
    private let downloads: BookDownloads?
    private var starting: [String: UUID] = [:]
    private let audioSession: BookRangeSession.SessionFactory
    private var audio: BookRangeSession?
    private var http: BookTransport
    private var generation = UUID()
    private var connection: Connection?
    private var access: String?
    private var needsReconnect = false
    private let onExpiry: () -> Void
    private let onReplacement: () -> Void
    private var renewal: Task<String, Error>?
    private var catalog = BookCatalog()
    private var shelf: BookShelf {
        let books = catalog.books.map { book in
            var result = book
            result.downloadable = book.supported && catalog.tracks?[book.id] != nil
            return result
        }
        return BookShelf(library: connection?.library.name, books: books, problem: catalog.problem)
    }

    private func directory(_ saved: Connection) -> URL {
        folder(saved.owner).appendingPathComponent(saved.cache.uuidString, isDirectory: true)
    }

    private func persist(_ value: BookCatalog, for saved: Connection) throws {
        let url = directory(saved)
        do {
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            try JSONEncoder().encode(value).write(to: url.appendingPathComponent("catalog.json"), options: .atomic)
        } catch { throw BookProblem.storage }
    }

    init(owner: String? = nil, folder: @escaping (String) -> URL,
         read: @escaping (String) throws -> String?, write: @escaping (String, String) throws -> Void,
         onExpiry: @escaping () -> Void = {}, onReplacement: @escaping () -> Void = {},
         transport: @escaping () -> BookTransport = BookTransport.ephemeral,
         downloads: BookDownloads? = nil,
         audioSession: @escaping BookRangeSession.SessionFactory = BookRangeSession.makeSession) {
        self.downloads = downloads
        self.onExpiry = onExpiry
        self.onReplacement = onReplacement
        self.audioSession = audioSession
        self.owner = owner
        self.folder = folder
        self.read = read
        self.write = write
        self.transport = transport
        http = transport()
    }

    func bindAccount(_ next: String?) {
        guard next != owner else { return }
        invalidateRequests()
        connection = nil
        catalog = BookCatalog()
        owner = next
    }

    /// Only after the administrator receipt. Never replace a private connection,
    /// including a deliberate disconnect. The credential stays in native code.
    func adoptLegacy(folder old: URL, read legacy: () throws -> String?, clear: () throws -> Void) throws {
        guard let owner, let text = try legacy(), !text.isEmpty else { return }
        if try read(owner) == nil {
            guard var fields = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                  fields["owner"] == nil else { throw BookProblem.storage }
            fields["owner"] = owner
            let data = try JSONSerialization.data(withJSONObject: fields)
            let saved = try JSONDecoder().decode(Connection.self, from: data)
            let from = old.appendingPathComponent(saved.cache.uuidString)
            let to = directory(saved)
            if FileManager.default.fileExists(atPath: from.path) && !FileManager.default.fileExists(atPath: to.path) {
                try FileManager.default.createDirectory(at: folder(owner), withIntermediateDirectories: true)
                try FileManager.default.moveItem(at: from, to: to)
            }
            let scoped = String(decoding: data, as: UTF8.self)
            try write(owner, scoped)
            guard try read(owner) == scoped else { throw BookProblem.storage }
        }
        if FileManager.default.fileExists(atPath: old.path) { try FileManager.default.removeItem(at: old) }
        try clear()
    }

    func current() -> BookShelf {
        guard let owner else { return BookShelf() }
        if connection == nil {
            do {
                if let text = try read(owner), !text.isEmpty {
                    let saved = try JSONDecoder().decode(Connection.self, from: Data(text.utf8))
                    guard saved.owner == owner else { return BookShelf() }
                    connection = saved
                    let file = directory(saved).appendingPathComponent("catalog.json")
                    if let data = try? Data(contentsOf: file), let cached = try? JSONDecoder().decode(BookCatalog.self, from: data) {
                        catalog = cached
                        needsReconnect = cached.problem == .expired
                    } else {
                        catalog = BookCatalog(problem: .unreachable)
                        for info in try downloads?.recordings(saved.cache) ?? [] {
                            catalog.books.append(info.book)
                            catalog.items[info.book.id] = info.item
                            catalog.tracks?[info.book.id] = info.track
                        }
                    }
                }
            } catch { return BookShelf(problem: .storage) }
        }
        return shelf
    }

    private func save(_ value: Connection) throws {
        do {
            guard let owner, owner == value.owner else { throw BookProblem.storage }
            try write(owner, String(decoding: JSONEncoder().encode(value), as: UTF8.self))
            connection = value
        } catch { throw BookProblem.storage }
    }

    // Invalidate first. URLSession cancellation cannot recall a completion already queued.
    private func invalidateRequests() {
        generation = UUID()
        starting.removeAll()
        renewal?.cancel()
        renewal = nil
        http.cancel()
        audio?.cancel()
        audio = nil
        http = transport()
        access = nil
        needsReconnect = false
    }

    func disconnect() throws {
        if let owner { try clearAccount(owner) }
    }

    /// The cleanup marker can outlive this process and the active account.
    func clearAccount(_ previous: String) throws {
        if previous == owner {
            invalidateRequests()
            connection = nil
            catalog = BookCatalog()
        }
        if let downloads, let text = try read(previous), !text.isEmpty {
            let saved = try JSONDecoder().decode(Connection.self, from: Data(text.utf8))
            guard saved.owner == previous else { throw BookProblem.storage }
            try downloads.clear(saved.cache)
        }
        try write(previous, "")
        let cache = folder(previous)
        if FileManager.default.fileExists(atPath: cache.path) { try FileManager.default.removeItem(at: cache) }
    }

    func connect(address: String, username: String, password: String,
                 choose: ([BookLibrary]) async -> BookLibrary?) async -> BookShelf {
        guard let owner else { return BookShelf() }
        invalidateRequests()
        let attempt = generation
        struct Libraries: Decodable { let libraries: [BookLibrary] }
        do {
            guard let origin = BookOrigin(address) else { throw BookProblem.invalid }
            var request = try origin.request("/login")
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("true", forHTTPHeaderField: "x-return-tokens")
            request.httpBody = try JSONEncoder().encode(["username": username, "password": password])
            let (status, data) = try await http.send(request)
            guard attempt == generation, !Task.isCancelled else { return BookShelf() }
            if status == 401 || status == 403 { throw BookProblem.denied }
            guard status == 200 else { throw BookProblem.unreachable }
            let user = try JSONDecoder().decode(Login.self, from: data).user
            guard !user.accessToken.isEmpty, !user.refreshToken.isEmpty else { throw BookProblem.denied }
            var list = try origin.request("/api/libraries")
            list.setValue("Bearer " + user.accessToken, forHTTPHeaderField: "Authorization")
            let (code, bytes) = try await http.send(list)
            guard attempt == generation, !Task.isCancelled else { return BookShelf() }
            guard code == 200 else { throw BookProblem.unreachable }
            let choices = try JSONDecoder().decode(Libraries.self, from: bytes).libraries.filter { $0.mediaType == "book" }
            guard !choices.isEmpty else { throw BookProblem.noLibraries }
            let selection = await choose(choices)
            guard attempt == generation, !Task.isCancelled else { return BookShelf() }
            guard let library = selection, choices.contains(library) else { return shelf }
            let previous = connection
            var next = Connection(owner: owner, address: origin, listener: user.id, library: library, refreshToken: user.refreshToken)
            // A username can be reassigned. Only the authenticated server ID
            // and selected library can authorize reusing a private cache.
            if let previous, let id = user.id, !id.isEmpty, id == previous.listener,
               previous.address == origin, previous.library.id == library.id {
                next.cache = previous.cache
            }
            if let previous, previous.cache != next.cache { try downloads?.clear(previous.cache) }
            try save(next)
            invalidateRequests()
            access = user.accessToken
            if previous?.cache != next.cache {
                catalog = BookCatalog()
                if let previous {
                    onReplacement()
                    try? FileManager.default.removeItem(at: directory(previous))
                }
            }
            return await refresh()
        } catch {
            guard attempt == generation, !Task.isCancelled else { return BookShelf() }
            catalog.problem = error as? BookProblem ?? .unreachable
            return shelf
        }
    }

    private func requireReconnect() -> BookProblem {
        if !needsReconnect, let connection {
            needsReconnect = true
            access = nil
            catalog.problem = .expired
            try? persist(catalog, for: connection)
            onExpiry()
        }
        return .expired
    }

    /// Concurrent artwork and audio requests may discover the same expiry.
    private func token(replacing rejected: String? = nil) async throws -> String {
        guard !needsReconnect else { throw BookProblem.expired }
        if let access, access != rejected { return access }
        if let renewal { return try await renewal.value }
        guard var saved = connection else { throw BookProblem.expired }
        let epoch = generation
        let task = Task { () throws -> String in
            defer { if epoch == generation { renewal = nil } }
            guard epoch == generation else { throw CancellationError() }
            var request = try saved.address.request("/auth/refresh")
            request.httpMethod = "POST"
            request.setValue(saved.refreshToken, forHTTPHeaderField: "x-refresh-token")
            let (code, bytes) = try await http.send(request)
            guard epoch == generation else { throw CancellationError() }
            if code == 401 || code == 403 {
                throw requireReconnect()
            }
            guard code == 200 else { throw BookProblem.unreachable }
            guard let user = try? JSONDecoder().decode(Login.self, from: bytes).user,
                  !user.accessToken.isEmpty, !user.refreshToken.isEmpty else {
                throw requireReconnect()
            }
            guard !needsReconnect else { throw BookProblem.expired }
            if let id = user.id, let listener = saved.listener, listener != id { throw requireReconnect() }
            saved.refreshToken = user.refreshToken
            try save(saved)
            access = user.accessToken
            return user.accessToken
        }
        renewal = task
        return try await task.value
    }

    private func authorized(_ request: URLRequest, epoch: UUID) async throws -> Data {
        guard generation == epoch else { throw CancellationError() }
        var bearer = try await token()
        for attempt in 0...1 {
            guard generation == epoch else { throw CancellationError() }
            var copy = request
            copy.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            let (code, data) = try await http.send(copy)
            guard generation == epoch else { throw CancellationError() }
            if code == 200 { return data }
            if code == 401 && attempt == 0 {
                bearer = try await token(replacing: bearer)
                continue
            }
            if code == 401 || code == 403 { throw requireReconnect() }
            throw BookProblem.unreachable
        }
        throw BookProblem.expired
    }

    func refresh() async -> BookShelf {
        let epoch = generation
        let cached = current()
        guard let connection else { return cached }
        do {
            let catalog = try await BookCatalog.load(origin: connection.address, library: connection.library.id) { request in
                try await self.authorized(request, epoch: epoch)
            }
            guard epoch == generation else { return BookShelf() }
            guard !needsReconnect else { return shelf }
            try persist(catalog, for: connection)
            self.catalog = catalog
        } catch {
            guard epoch == generation else { return BookShelf() }
            guard !needsReconnect else { return shelf }
            catalog.problem = error as? BookProblem ?? .unreachable
            try? persist(catalog, for: connection)
        }
        return shelf
    }

    func downloadProgress() throws -> [BookTransferProgress] {
        guard let connection else { return [] }
        return try downloads?.progress(connection.cache) ?? []
    }

    func downloadStates() throws -> [BookDownloadState] {
        guard let connection else { return [] }
        return try downloads?.states(connection.cache, catalog: catalog) ?? []
    }

    /// A delayed 401 must not invalidate a newer login or retry a cancelled transfer.
    func rejectedDownload(_ transfer: DownloadTransfer, authorization: String?, status: Int) {
        guard transfer.library == connection?.cache, let access, authorization == "Bearer " + access,
              downloads?.failed(transfer) == true else { return }
        if status == 403 { _ = requireReconnect() }
        else if status == 401 { self.access = nil }
    }

    func download(id: String) async throws {
        guard let connection, let downloads, let info = catalog.recording(id) else { throw BookProblem.invalid }
        guard starting[id] == nil else { return }
        let attempt = UUID()
        starting[id] = attempt
        defer { if starting[id] == attempt { starting[id] = nil } }
        let bearer = try await token()
        guard starting[id] == attempt, let current = catalog.recording(id), current.matches(info) else {
            throw CancellationError()
        }
        var request = try connection.address.request("/api/items/\(info.item)/file/\(info.track.file)")
        request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        try downloads.start(connection.cache, info, request: request)
    }

    func removeDownload(id: String) throws {
        starting[id] = nil
        guard let connection else { return }
        try downloads?.remove(connection.cache, id: id)
    }

    func stream(id: String, owner: String) throws -> RangeStream {
        guard let connection, connection.owner == owner else { throw BookStreamError.reconnect }
        guard let item = catalog.items[id], let book = catalog.books.first(where: { $0.id == id }),
              book.supported, let track = catalog.tracks?[id] else { throw BookStreamError.unsupported }
        let request = try connection.address.request("/api/items/\(item)/file/\(track.file)")
        let epoch = generation
        return RangeStream(format: book.format, length: track.length, chapters: track.chapters ?? []) { range in
            do { return try await self.readAudio(request, id: id, epoch: epoch, range: range, length: track.length) }
            catch BookProblem.expired { throw BookStreamError.reconnect }
            catch is CancellationError { throw CancellationError() }
            catch let failure as BookStreamError { throw failure }
            catch { throw BookStreamError.network }
        }
    }

    private func readAudio(_ request: URLRequest, id: String, epoch: UUID, range: Range<Int64>, length: Int64) async throws -> Data {
        guard epoch == generation else { throw CancellationError() }
        guard !range.isEmpty, range.lowerBound >= 0, range.upperBound <= length,
              range.upperBound - range.lowerBound <= RangeStream.chunkSize else { throw BookStreamError.range }
        if let key = connection?.cache, let url = request.url,
           let bytes = downloads?.read(key, id: id, address: url, length: length, range: range) { return bytes }
        var bearer = try await token()
        var copy = request
        copy.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        var renewed = false
        var prefix: Data?
        while true {
            guard epoch == generation else { throw CancellationError() }
            try Task.checkCancellation()
            let start = range.lowerBound + Int64(prefix?.count ?? 0)
            copy.setValue("bytes=\(start)-\(range.upperBound - 1)", forHTTPHeaderField: "Range")
            copy.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            do {
                let audio = self.audio ?? BookRangeSession(makeSession: audioSession)
                self.audio = audio
                let bytes = try await audio.read(copy, range: start..<range.upperBound, length: length)
                guard epoch == generation else { throw CancellationError() }
                try Task.checkCancellation()
                return prefix.map { $0 + bytes } ?? bytes
            } catch BookStreamError.reconnect {
                guard epoch == generation else { throw CancellationError() }
                throw requireReconnect()
            } catch is ExpiredBookToken {
                guard epoch == generation else { throw CancellationError() }
                guard !renewed else { throw requireReconnect() }
                try Task.checkCancellation()
                renewed = true
                bearer = try await token(replacing: bearer)
            } catch let interruption as InterruptedBookRead {
                guard prefix == nil, interruption.prefix.count < range.count else { throw BookStreamError.network }
                prefix = interruption.prefix
                try await Task.sleep(for: .milliseconds(250))
            }
        }
    }

    func cover(id: String) async -> Data? {
        guard let connection, let item = catalog.items[id] else { return nil }
        let file = directory(connection).appendingPathComponent(id + ".trimmed")
        if let cached = try? Data(contentsOf: file) { return cached }
        // Earlier builds kept covers under this name, as the server sent them.
        let untrimmed = directory(connection).appendingPathComponent(id)
        if let cached = try? Data(contentsOf: untrimmed) {
            let cover = CoverBars.trimmed(cached)
            if (try? cover.write(to: file, options: .atomic)) != nil { try? FileManager.default.removeItem(at: untrimmed) }
            return cover
        }
        do {
            let request = try connection.address.request("/api/items/\(item)/cover?width=320&format=jpeg")
            let epoch = generation
            let data = try await authorized(request, epoch: epoch)
            guard generation == epoch else { return nil }
            guard !data.isEmpty, data.count <= 1_048_576 else { return nil }
            let cover = CoverBars.trimmed(data)
            try? cover.write(to: file, options: .atomic)
            return cover
        } catch { return nil }
    }
}

/// The main queue orders bridge calls. Wait only until the preceding call
/// enters the shelf actor. Network reads then overlap, and a disconnect can
/// invalidate every suspended operation without waiting for any HTTP reply.
@MainActor
final class BookCommands {
    private let books: Audiobookshelf
    private var accepted: Task<Void, Never>?

    init(_ books: Audiobookshelf) { self.books = books }

    @discardableResult
    func submit(_ action: @escaping (isolated Audiobookshelf) async -> Void) -> Task<Void, Never> {
        let previous = accepted
        let (started, signal) = AsyncStream<Void>.makeStream()
        accepted = Task { for await _ in started {} }
        return Task { [books] in
            await previous?.value
            await books.accept(signal, action)
        }
    }
}

private extension Audiobookshelf {
    func accept(_ signal: AsyncStream<Void>.Continuation, _ action: (isolated Audiobookshelf) async -> Void) async {
        signal.finish()
        if !Task.isCancelled { await action(self) }
    }
}
