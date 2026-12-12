import Foundation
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
    var secret: String?
    var cancelled = false
    var handler: (URLRequest) async throws -> (Int, String) = { request in
        XCTFail("Unexpected request")
        return (500, "")
    }

    deinit { try? FileManager.default.removeItem(at: folder) }

    func launch() -> Audiobookshelf {
        Audiobookshelf(folder: folder, read: { self.secret }, write: { self.secret = $0 }, transport: {
            BookTransport(send: { request in
                XCTAssertEqual(request.url?.host, "books.example")
                XCTAssertEqual(request.url?.scheme, "https")
                XCTAssertFalse(request.url!.absoluteString.contains("PRIVATE"))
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
        XCTAssertFalse(FileManager.default.fileExists(atPath: fixture.folder.path))
    }
}
