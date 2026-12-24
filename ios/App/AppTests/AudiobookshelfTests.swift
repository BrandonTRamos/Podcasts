import CoreGraphics
import Foundation
import ImageIO
import XCTest

final class AudiobookshelfTests: XCTestCase {
    func testOnlyConfiguredHTTPSOriginCanReceiveCredentials() throws {
        let origin = try XCTUnwrap(BookOrigin("https://BOOKS.example:443/"))
        XCTAssertEqual(origin.address, "https://books.example")
        for unsafe in ["http://books.example", "https://user:pass@books.example", "https://books.example/a",
                       "https://books.example?token=secret", "https://books.example#fragment", "https://"] {
            XCTAssertNil(BookOrigin(unsafe))
        }
        for path in ["//elsewhere.example", "https://elsewhere.example/login", "/../login"] {
            XCTAssertThrowsError(try origin.request(path))
        }
        let url = try XCTUnwrap(try origin.request("/api/libraries").url)
        XCTAssertEqual(url.absoluteString, "https://books.example/api/libraries")
    }
}

extension AudiobookshelfTests {
    func testRedirectCannotReplayLoginOrAuthorization() throws {
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let url = URL(string: "https://books.example/login")!
        let reply = HTTPURLResponse(url: url, statusCode: 307, httpVersion: nil, headerFields: nil)!
        let other = URLRequest(url: URL(string: "https://other.example/login")!)
        let answered = expectation(description: "No redirect")
        BookRedirects().urlSession(session, task: session.dataTask(with: url),
                                   willPerformHTTPRedirection: reply, newRequest: other) { next in
            XCTAssertNil(next)
            answered.fulfill()
        }
        wait(for: [answered], timeout: 1)
    }
}

private final class Fixture {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    var secrets: [String: String] = [:]
    var secret: String? { secrets["first"] }
    var cancelled = false
    var host = "books.example"
    /// What the server sends for every cover, in place of the handler's reply.
    var cover: Data?
    var handler: (URLRequest) async throws -> (Int, String) = { request in
        XCTFail("Unexpected request")
        return (500, "")
    }

    deinit { try? FileManager.default.removeItem(at: folder) }

    func launch(onExpiry: @escaping () -> Void = {}) -> Audiobookshelf {
        Audiobookshelf(owner: "first", folder: { self.folder.appendingPathComponent($0) },
                       read: { self.secrets[$0] }, write: { self.secrets[$0] = $1 }, onExpiry: onExpiry, transport: {
            BookTransport(send: { request in
                XCTAssertEqual(request.url?.host, self.host)
                XCTAssertEqual(request.url?.scheme, "https")
                XCTAssertFalse(request.url!.absoluteString.contains("PRIVATE"))
                if let cover = self.cover, request.url!.path.hasSuffix("/cover") { return (200, cover) }
                let (code, content) = try await self.handler(request)
                return (code, Data(content.utf8))
            }, cancel: { self.cancelled = true })
        })
    }

    static let tokens = #"{"user":{"accessToken":"PRIVATE-access","refreshToken":"PRIVATE-refresh"}}"#
    static let libraries = #"{"libraries":[{"id":"p","name":"Shows","mediaType":"podcast"},{"id":"a","name":"A","mediaType":"book"},{"id":"b","name":"B","mediaType":"book"}]}"#

    func login(_ app: Audiobookshelf) async -> BookShelf {
        await app.connect(address: "https://books.example", username: "listener", password: "PRIVATE-password") { choices in
            XCTAssertEqual(choices.map(\.name), ["A", "B"])
            return choices.last
        }
    }
}

extension AudiobookshelfTests {
    func testMobileLoginSelectsOnlyBookLibrariesAndKeepsJustRefreshCredentials() async throws {
        let fixture = Fixture()
        fixture.handler = { request in
            switch request.url!.path {
            case "/login":
                XCTAssertEqual(request.httpMethod, "POST")
                XCTAssertEqual(request.value(forHTTPHeaderField: "x-return-tokens"), "true")
                let login = try JSONDecoder().decode([String: String].self, from: XCTUnwrap(request.httpBody))
                XCTAssertEqual(login, ["username": "listener", "password": "PRIVATE-password"])
                return (200, Fixture.tokens)
            case "/api/libraries": return (200, Fixture.libraries)
            case "/api/libraries/b/items":
                XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer PRIVATE-access")
                return (200, #"{"total":0,"results":[]}"#)
            default: XCTFail("Unexpected route"); return (404, "")
            }
        }
        let shelf = await fixture.login(fixture.launch())
        XCTAssertEqual(shelf.library, "B")
        XCTAssertNil(shelf.problem)
        XCTAssertTrue(shelf.books.isEmpty)
        let secret = try XCTUnwrap(fixture.secret)
        XCTAssertTrue(secret.contains("PRIVATE-refresh"))
        XCTAssertFalse(secret.contains("PRIVATE-access"))
        XCTAssertFalse(secret.contains("PRIVATE-password"))
        let restored = await fixture.launch().current()
        XCTAssertEqual(restored.library, "B")
        let output = String(decoding: try JSONEncoder().encode(restored), as: UTF8.self)
        XCTAssertFalse(output.contains("PRIVATE"))
        XCTAssertFalse(output.contains("books.example"))
    }
}

private extension Fixture {
    static func catalog(_ request: URLRequest, title: String = "North") throws -> (Int, String) {
        let url = request.url!
        switch url.path {
        case "/login": return (200, tokens)
        case "/api/libraries": return (200, libraries)
        case "/api/libraries/b/items":
            let page = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "page" }
            guard let number = page?.value, ["0", "1"].contains(number) else { return (400, "") }
            return (200, #"{"total":2,"results":[{"libraryId":"b","id":"item-\#(number)"}]}"#)
        case "/api/items/batch/get":
            let ids = try JSONDecoder().decode([String: [String]].self, from: XCTUnwrap(request.httpBody))
            let id = try XCTUnwrap(ids["libraryItemIds"]?.first)
            let codec = id == "item-0" ? "aac" : "alac"
            return (200, #"""
            {"libraryItems":[{"id":"\#(id)","libraryId":"b","mediaType":"book","path":"PRIVATE-path",
              "media":{"metadata":{"title":"\#(title)","authorName":"A. Hill","narratorName":"T. Reed","publishedYear":"2022"},
              "duration":4521.5,"coverPath":"PRIVATE-art","tracks":[{"contentUrl":"PRIVATE-\#(UUID())"}],
              "audioFiles":[{"metadata":{"ext":".m4b"},"codec":"\#(codec)"}]}}]}
            """#)
        default: return (500, "")
        }
    }
}

extension AudiobookshelfTests {
    func testAllPagesAndRecordingIdentityAcrossNewInstallAndRename() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        let first = await fixture.login(fixture.launch())
        XCTAssertEqual(first.books.count, 2)
        let book = try XCTUnwrap(first.books.first)
        XCTAssertEqual(book.title, "North")
        XCTAssertEqual(book.author, "A. Hill")
        XCTAssertEqual(book.duration, 4521.5)
        XCTAssertTrue(book.edition.contains("T. Reed"))
        XCTAssertEqual(book.format, "M4B")
        XCTAssertTrue(book.supported)
        XCTAssertEqual(first.books.last?.supported, false)
        XCTAssertNotEqual(book.id, first.books.last?.id)
        XCTAssertFalse(book.id.contains("item-0"))
        let output = String(decoding: try JSONEncoder().encode(first), as: UTF8.self)
        XCTAssertFalse(output.contains("PRIVATE"))
        let other = Fixture()
        other.handler = { try Fixture.catalog($0, title: "New name") }
        let second = await other.login(other.launch())
        XCTAssertEqual(second.books.first?.title, "New name")
        XCTAssertEqual(second.books.first?.id, book.id)
    }
}

extension AudiobookshelfTests {
    func testRelaunchRotatesRefreshCredentialAndExpiredRenewalRequiresReconnection() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        _ = await fixture.login(fixture.launch())
        fixture.handler = { request in
            if request.url?.path == "/auth/refresh" {
                XCTAssertEqual(request.httpMethod, "POST")
                XCTAssertEqual(request.value(forHTTPHeaderField: "x-refresh-token"), "PRIVATE-refresh")
                return (200, #"{"user":{"accessToken":"PRIVATE-new","refreshToken":"PRIVATE-rotated"}}"#)
            }
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer PRIVATE-new")
            return try Fixture.catalog(request, title: "Refreshed")
        }
        let app = fixture.launch()
        let updated = await app.refresh()
        XCTAssertEqual(updated.books.first?.title, "Refreshed")
        XCTAssertTrue(try XCTUnwrap(fixture.secret).contains("PRIVATE-rotated"))
        fixture.handler = { request in
            if request.url?.path == "/auth/refresh" {
                XCTAssertEqual(request.value(forHTTPHeaderField: "x-refresh-token"), "PRIVATE-rotated")
            }
            return (401, "PRIVATE-untrusted response")
        }
        let expired = await app.refresh()
        XCTAssertEqual(expired.problem, .expired)
        XCTAssertFalse(String(decoding: try JSONEncoder().encode(expired), as: UTF8.self).contains("PRIVATE"))
    }
}

extension AudiobookshelfTests {
    func testIncompleteSecondPageKeepsOldCatalogAndPrivateCoversAcrossRestart() async throws {
        let fixture = Fixture()
        fixture.handler = { request in
            if request.url?.path == "/api/items/item-0/cover" {
                XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer PRIVATE-access")
                return (200, "synthetic thumbnail")
            }
            return try Fixture.catalog(request)
        }
        let app = fixture.launch()
        let connected = await fixture.login(app)
        let id = try XCTUnwrap(connected.books.first?.id)
        let image = await app.cover(id: id)
        XCTAssertEqual(image, Data("synthetic thumbnail".utf8))
        fixture.handler = { request in
            if request.url?.query?.contains("page=1") == true { throw URLError(.notConnectedToInternet) }
            return try Fixture.catalog(request, title: "Partial")
        }
        let failed = await app.refresh()
        XCTAssertEqual(failed.problem, .unreachable)
        fixture.handler = { _ in XCTFail("Cached reads must not need the server"); return (500, "") }
        let restarted = fixture.launch()
        let cached = await restarted.current()
        XCTAssertEqual(cached.books.map(\.title), ["North", "North"])
        XCTAssertEqual(cached.problem, .unreachable)
        let restored = await restarted.cover(id: id)
        XCTAssertEqual(restored, image)
    }
}

extension AudiobookshelfTests {
    func testDisconnectCancelsRenewalAndLateReplyCannotRestoreSessionOrFiles() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        _ = await fixture.login(fixture.launch())
        let app = fixture.launch()
        let started = expectation(description: "Renewal in flight")
        let (replies, release) = AsyncStream<Void>.makeStream()
        fixture.handler = { request in
            if request.url?.path == "/auth/refresh" {
                started.fulfill()
                for await _ in replies { break }
                return (200, Fixture.tokens)
            }
            XCTFail("A disconnected session sent another request")
            return (500, "")
        }
        let pending = Task { await app.refresh() }
        await fulfillment(of: [started], timeout: 2)
        try await app.disconnect()
        XCTAssertTrue(fixture.cancelled)
        release.finish()
        let late = await pending.value
        XCTAssertNil(late.library)
        XCTAssertTrue(late.books.isEmpty)
        XCTAssertTrue(fixture.secret?.isEmpty != false)
        let reopened = await fixture.launch().current()
        XCTAssertNil(reopened.library)
        XCTAssertFalse(FileManager.default.fileExists(atPath: fixture.folder.appendingPathComponent("first").path))
    }
}

extension AudiobookshelfTests {
    func testReconnectKeepsCachedTitlesAndCoversOnlyForSameServerListenerAndLibrary() async throws {
        let fixture = Fixture()
        var listener = "A"
        var offline = false
        fixture.handler = { request in
            switch request.url!.path {
            case "/login":
                return (200, #"{"user":{"id":"\#(listener)","accessToken":"PRIVATE","refreshToken":"PRIVATE-r"}}"#)
            case "/api/libraries": return (200, Fixture.libraries)
            case "/api/items/item-0/cover" where !offline: return (200, "thumbnail")
            default:
                if offline { throw URLError(.networkConnectionLost) }
                return try Fixture.catalog(request)
            }
        }
        let app = fixture.launch()
        let initial = await fixture.login(app)
        let id = try XCTUnwrap(initial.books.first?.id)
        let image = await app.cover(id: id)
        XCTAssertNotNil(image)
        offline = true
        let reconnected = await fixture.login(app)
        XCTAssertEqual(reconnected.problem, .unreachable)
        XCTAssertEqual(reconnected.books.first?.title, "North")
        let restarted = fixture.launch()
        let cached = await restarted.current()
        XCTAssertEqual(cached.books.first?.id, id)
        let restored = await restarted.cover(id: id)
        XCTAssertEqual(restored, image)
        listener = "B"
        let other = await fixture.login(restarted)
        XCTAssertTrue(other.books.isEmpty)
        let removed = await restarted.cover(id: id)
        XCTAssertNil(removed)
        offline = false
        _ = await fixture.login(restarted)
        offline = true
        let changed = await restarted.connect(address: "https://books.example", username: "listener",
                                               password: "PRIVATE-password") { $0.first }
        XCTAssertTrue(changed.books.isEmpty)
        offline = false
        _ = await fixture.login(restarted)
        offline = true
        fixture.host = "another.example"
        let migrated = await restarted.connect(address: "https://another.example", username: "listener",
                                                password: "PRIVATE-password") { $0.last }
        XCTAssertTrue(migrated.books.isEmpty)
        let afterMigration = await fixture.launch().current()
        XCTAssertTrue(afterMigration.books.isEmpty)
    }
}

extension AudiobookshelfTests {
    func testDeniedCoverRenewalWinsOverConcurrentCatalogSuccessAndRelaunch() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        let notified = expectation(description: "Tell the page before the catalog returns")
        notified.assertForOverFulfill = true
        let app = fixture.launch(onExpiry: { notified.fulfill() })
        let connected = await fixture.login(app)
        let id = try XCTUnwrap(connected.books.first?.id)
        let started = expectation(description: "Last catalog page in flight")
        let (waiting, release) = AsyncStream<Void>.makeStream()
        fixture.handler = { request in
            if request.url!.path.hasSuffix("/cover") || request.url!.path == "/auth/refresh" { return (401, "") }
            if request.url!.path == "/api/items/batch/get",
               String(decoding: request.httpBody ?? Data(), as: UTF8.self).contains("item-1") {
                started.fulfill()
                for await _ in waiting { break }
            }
            return try Fixture.catalog(request)
        }
        let pending = Task { await app.refresh() }
        await fulfillment(of: [started], timeout: 2)
        let image = await app.cover(id: id)
        XCTAssertNil(image)
        await fulfillment(of: [notified], timeout: 2)
        let expired = await app.current()
        XCTAssertEqual(expired.problem, .expired)
        release.finish()
        let late = await pending.value
        XCTAssertEqual(late.problem, .expired)
        let relaunched = await fixture.launch().current()
        XCTAssertEqual(relaunched.problem, .expired)
    }
}

extension AudiobookshelfTests {
    @MainActor
    func testBridgeAcceptsCommandsInOrderWithoutBlockingDisconnectBehindAnOutstandingCover() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        let shelf = fixture.launch()
        let connected = await fixture.login(shelf)
        let id = try XCTUnwrap(connected.books.first?.id)
        let commands = BookCommands(shelf)
        let started = expectation(description: "Cover in flight")
        let (waiting, release) = AsyncStream<Void>.makeStream()
        fixture.handler = { _ in
            started.fulfill()
            for await _ in waiting { break }
            return (200, "obsolete")
        }
        let cover = commands.submit { books in
            let image = await books.cover(id: id)
            XCTAssertNil(image)
        }
        await fulfillment(of: [started], timeout: 2)
        let cleared = expectation(description: "Current sees the completed disconnect")
        commands.submit { books in
            do { try books.disconnect() } catch { XCTFail("Disconnect failed") }
        }
        commands.submit { books in
            XCTAssertNil(books.current().library)
            cleared.fulfill()
        }
        await fulfillment(of: [cleared], timeout: 2)
        release.finish()
        await cover.value
    }
}

extension AudiobookshelfTests {
    @MainActor
    func testReplacedPageCannotInstallCredentialsAfterItsLibraryPickerReturns() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        let shelf = fixture.launch()
        let commands = BookCommands(shelf)
        let presented = expectation(description: "Library picker open")
        let (waiting, release) = AsyncStream<Void>.makeStream()
        let signIn = commands.submit { books in
            _ = await books.connect(address: "https://books.example", username: "test", password: "test") { choices in
                presented.fulfill()
                for await _ in waiting { break }
                return choices.last
            }
        }
        await fulfillment(of: [presented], timeout: 2)
        signIn.cancel()
        release.finish()
        await signIn.value
        let current = await shelf.current()
        XCTAssertNil(current.library)
        XCTAssertNil(fixture.secret)
    }
}

extension AudiobookshelfTests {
    func testTinCanHandoverHidesCoversAndCancelsOutstandingRenewal() async throws {
        let fixture = Fixture()
        fixture.handler = { request in
            if request.url?.path.hasSuffix("/cover") == true { return (200, "first cover") }
            return try Fixture.catalog(request)
        }
        let first = fixture.launch()
        let connected = await fixture.login(first)
        let id = try XCTUnwrap(connected.books.first?.id)
        let image = await first.cover(id: id)
        XCTAssertNotNil(image)

        let app = fixture.launch()
        let started = expectation(description: "First account renewing")
        let (waiting, release) = AsyncStream<Void>.makeStream()
        fixture.handler = { request in
            if request.url?.path == "/auth/refresh" {
                started.fulfill()
                for await _ in waiting { break }
                return (200, Fixture.tokens)
            }
            return try Fixture.catalog(request, title: "Second")
        }
        let pending = Task { await app.refresh() }
        await fulfillment(of: [started], timeout: 2)
        await app.bindAccount(nil)
        let hidden = await app.current()
        XCTAssertNil(hidden.library)
        await app.bindAccount("second")
        let other = await app.refresh()
        XCTAssertNil(other.library)
        let cover = await app.cover(id: id)
        XCTAssertNil(cover)
        let newShelf = await fixture.login(app)
        XCTAssertEqual(newShelf.books.first?.title, "Second")
        release.finish()
        let late = await pending.value
        XCTAssertTrue(late.books.isEmpty)
        let current = await app.current()
        XCTAssertEqual(current.books.first?.title, "Second")
        let original = await fixture.launch().current()
        XCTAssertEqual(original.books.first?.title, "North")
    }
}

extension AudiobookshelfTests {
    func testVerifiedAdoptionKeepsTheShelfNativeAndClearsTheOldCredential() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        _ = await fixture.login(fixture.launch())
        let data = Data(try XCTUnwrap(fixture.secret).utf8)
        var fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        fields.removeValue(forKey: "owner")
        fixture.secrets.removeAll()
        var legacy = String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
        let folder = fixture.folder.appendingPathComponent("legacy")
        try FileManager.default.moveItem(at: fixture.folder.appendingPathComponent("first"), to: folder)
        let app = fixture.launch()
        try await app.adoptLegacy(folder: folder, read: { legacy }, clear: { legacy = "" })
        XCTAssertTrue(legacy.isEmpty)
        let reopened = fixture.launch()
        let original = await reopened.current()
        XCTAssertEqual(original.books.first?.title, "North")
        await reopened.bindAccount("second")
        let other = await reopened.current()
        XCTAssertNil(other.library)
    }
}

/// A generated cover. Its art is red above and sand below, and it may have bars or a title.
private struct Cover {
    static let red = CGColor(srgbRed: 0.78, green: 0.33, blue: 0.24, alpha: 1)
    static let sand = CGColor(srgbRed: 0.91, green: 0.72, blue: 0.45, alpha: 1)
    static let nearBlack = CGColor(srgbRed: 0.05, green: 0.05, blue: 0.05, alpha: 1)
    static let navy = CGColor(srgbRed: 0.1, green: 0.11, blue: 0.18, alpha: 1)
    static let white = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)

    private let side = 320
    var background = nearBlack
    /// Where the art is, from the top left. The rest is background.
    var art: CGRect?
    /// A white block, as lettering would be.
    var title: CGRect?

    func file() throws -> Data {
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        let context = try XCTUnwrap(CGContext(
            data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
            space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ))
        // Core Graphics counts up from the bottom.
        context.translateBy(x: 0, y: CGFloat(side))
        context.scaleBy(x: 1, y: -1)
        context.setFillColor(background)
        context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        if let art {
            let (upper, lower) = art.divided(atDistance: art.height * 0.6, from: .minYEdge)
            context.setFillColor(Self.red)
            context.fill(upper)
            context.setFillColor(Self.sand)
            context.fill(lower)
        }
        if let title {
            context.setFillColor(Self.white)
            context.fill(title)
        }
        let image = try XCTUnwrap(context.makeImage())
        let data = NSMutableData()
        let file = try XCTUnwrap(CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil))
        CGImageDestinationAddImage(file, image, [kCGImageDestinationLossyCompressionQuality: 0.6] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(file))
        return data as Data
    }
}

private extension Fixture {
    /// The cover that the app is given when the server sends this one.
    static func shown(_ sent: Data) async throws -> Data? {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        fixture.cover = sent
        let app = fixture.launch()
        let shelf = await fixture.login(app)
        return await app.cover(id: try XCTUnwrap(shelf.books.first?.id))
    }
}

extension AudiobookshelfTests {
    /// It is the art alone: about this size, with none of the bar left on any side, and the right way up.
    private func assertArt(_ cover: Data?, width: Int, height: Int, line: UInt = #line) throws {
        let source = try XCTUnwrap(CGImageSourceCreateWithData(try XCTUnwrap(cover, line: line) as CFData, nil), line: line)
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil), line: line)
        XCTAssertLessThanOrEqual(abs(image.width - width), 6, "\(image.width) wide", line: line)
        XCTAssertLessThanOrEqual(abs(image.height - height), 6, "\(image.height) high", line: line)
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        let context = try XCTUnwrap(CGContext(
            data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4,
            space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let data = try XCTUnwrap(context.data)
        let bytes = withExtendedLifetime(context) { Data(bytes: data, count: image.width * image.height * 4) }
        func pixel(_ x: Int, _ y: Int) -> (red: UInt8, green: UInt8) {
            let start = (y * image.width + x) * 4
            return (bytes[start], bytes[start + 1])
        }
        let (right, bottom) = (image.width - 1, image.height - 1)
        for (x, y) in [(0, 0), (right / 2, 0), (right, 0), (0, bottom), (right / 2, bottom), (right, bottom),
                       (0, bottom / 2), (right, bottom / 2)] {
            XCTAssertGreaterThan(pixel(x, y).red, 130, "Dark at \(x), \(y)", line: line)
        }
        XCTAssertLessThan(pixel(right / 2, 5).green, 130, "Red is at the top", line: line)
        XCTAssertGreaterThan(pixel(right / 2, bottom - 5).green, 140, "Sand is at the bottom", line: line)
    }

    func testBlackBarsAtTheSidesOfACoverAreTrimmed() async throws {
        let sent = try Cover(art: CGRect(x: 61, y: 0, width: 198, height: 320)).file()
        try assertArt(await Fixture.shown(sent), width: 198, height: 320)
    }

    func testBlackBarsAtTheTopAndBottomOfACoverAreTrimmed() async throws {
        let sent = try Cover(art: CGRect(x: 0, y: 50, width: 320, height: 219)).file()
        try assertArt(await Fixture.shown(sent), width: 320, height: 219)
    }

    func testACoverWithoutMatchingBarsIsLeftAlone() async throws {
        let covers: [(String, Cover)] = [
            ("no bars", Cover(art: CGRect(x: 0, y: 0, width: 320, height: 320))),
            ("dark", Cover(background: Cover.navy, title: CGRect(x: 60, y: 140, width: 200, height: 30))),
            ("a title on black", Cover(title: CGRect(x: 60, y: 140, width: 200, height: 30))),
            ("a bar on the left only", Cover(art: CGRect(x: 61, y: 0, width: 259, height: 320))),
            ("a bar at the bottom only", Cover(art: CGRect(x: 0, y: 0, width: 320, height: 260))),
            ("bars of different widths", Cover(art: CGRect(x: 20, y: 0, width: 230, height: 320))),
            ("a bar broken by art", Cover(art: CGRect(x: 61, y: 0, width: 198, height: 320),
                                          title: CGRect(x: 0, y: 100, width: 320, height: 60))),
            ("less than half inside", Cover(art: CGRect(x: 90, y: 0, width: 140, height: 320))),
            ("almost black", Cover(title: CGRect(x: 158, y: 158, width: 4, height: 4))),
            ("all black", Cover())
        ]
        for (name, cover) in covers {
            let sent = try cover.file()
            let shown = try await Fixture.shown(sent)
            XCTAssertEqual(shown, sent, name)
        }
    }

    func testACoverThatCannotBeDecodedIsPassedThrough() async throws {
        let whole = try Cover(art: CGRect(x: 61, y: 0, width: 198, height: 320)).file()
        for sent in [Data("not a picture".utf8), Data(whole.prefix(20))] {
            let shown = try await Fixture.shown(sent)
            XCTAssertEqual(shown, sent)
        }
    }

    func testACoverCachedByAnEarlierBuildIsTrimmedOffline() async throws {
        let fixture = Fixture()
        fixture.handler = { try Fixture.catalog($0) }
        let shelf = await fixture.login(fixture.launch())
        let id = try XCTUnwrap(shelf.books.first?.id)
        let account = fixture.folder.appendingPathComponent("first")
        let cache = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: account, includingPropertiesForKeys: nil).first)
        // Earlier builds kept what the server sent, in a file with the book's ID as its name.
        try Cover(art: CGRect(x: 61, y: 0, width: 198, height: 320)).file().write(to: cache.appendingPathComponent(id))
        fixture.handler = { _ in throw URLError(.notConnectedToInternet) }
        let updated = fixture.launch()
        _ = await updated.current()
        let first = await updated.cover(id: id)
        try assertArt(first, width: 198, height: 320)
        let restarted = fixture.launch()
        _ = await restarted.current()
        let again = await restarted.cover(id: id)
        XCTAssertEqual(again, first)
    }
}
