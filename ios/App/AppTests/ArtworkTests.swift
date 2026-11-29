import ImageIO
import XCTest

final class ArtworkTests: XCTestCase {
    private let first = URL(string: "https://cdn.example.com/first.jpg")!
    private let second = URL(string: "https://cdn.example.com/second.jpg")!

    func testIsFetchedOnceForEpisodesThatShareIt() {
        var artwork = Artwork<String>()
        XCTAssertEqual(artwork.show(first), first)
        XCTAssertNil(artwork.show(first))
        XCTAssertNil(artwork.fetchMissing())
        XCTAssertNil(artwork.picture)
        XCTAssertTrue(artwork.fetched("first", from: first))
        XCTAssertNil(artwork.show(first))
        XCTAssertNil(artwork.fetchMissing())
        XCTAssertEqual(artwork.picture, "first")
    }

    func testIsGoneAtOnceWhenAnotherEpisodeReplacesItsOwn() {
        var artwork = Artwork<String>()
        _ = artwork.show(first)
        _ = artwork.fetched("first", from: first)
        XCTAssertEqual(artwork.show(second), second)
        XCTAssertNil(artwork.picture)
        XCTAssertFalse(artwork.fetched(nil, from: second))
        XCTAssertNil(artwork.picture)
    }

    func testIsNeverShownForALaterEpisodeThoughItArrivesLate() {
        var artwork = Artwork<String>()
        _ = artwork.show(first)
        _ = artwork.show(second)
        XCTAssertFalse(artwork.fetched("first", from: first))
        XCTAssertNil(artwork.picture)
        XCTAssertTrue(artwork.fetched("second", from: second))
        XCTAssertEqual(artwork.picture, "second")
    }

    func testIsNeverShownForAnEpisodeWithNone() {
        var artwork = Artwork<String>()
        _ = artwork.show(first)
        XCTAssertNil(artwork.show(nil))
        XCTAssertFalse(artwork.fetched("first", from: first))
        XCTAssertNil(artwork.picture)
        XCTAssertNil(artwork.fetchMissing())
    }

    func testIsKeptWhenAFetchMadeBeforeAnotherEpisodeCameAndWentEndsLast() {
        var artwork = Artwork<String>()
        _ = artwork.show(first)
        _ = artwork.show(second)
        XCTAssertEqual(artwork.show(first), first)
        XCTAssertTrue(artwork.fetched("first", from: first))
        XCTAssertFalse(artwork.fetched(nil, from: first))
        XCTAssertEqual(artwork.picture, "first")
    }

    func testIsTakenWhenAFetchMadeBeforeAnotherEpisodeCameAndWentFailsFirst() {
        var artwork = Artwork<String>()
        _ = artwork.show(first)
        _ = artwork.show(second)
        _ = artwork.show(first)
        XCTAssertFalse(artwork.fetched(nil, from: first))
        XCTAssertTrue(artwork.fetched("first", from: first))
        XCTAssertEqual(artwork.picture, "first")
    }

    func testIsFetchedAgainOnlyOnceItHasFailed() {
        var artwork = Artwork<String>()
        _ = artwork.show(first)
        XCTAssertNil(artwork.fetchMissing())
        XCTAssertFalse(artwork.fetched(nil, from: first))
        XCTAssertNil(artwork.show(first))
        XCTAssertEqual(artwork.fetchMissing(), first)
        XCTAssertTrue(artwork.fetched("first", from: first))
    }

    func testALargePictureIsMadeSmallerAndKeepsItsShape() throws {
        let picture = try XCTUnwrap(ArtworkFile.picture(from: try png(width: 3000, height: 1500)))
        XCTAssertEqual(picture.width, 1024)
        XCTAssertEqual(picture.height, 512)
    }

    func testASmallPictureStaysAsItIs() throws {
        let picture = try XCTUnwrap(ArtworkFile.picture(from: try png(width: 300, height: 300)))
        XCTAssertEqual(picture.width, 300)
        XCTAssertEqual(picture.height, 300)
    }

    func testAPictureTooLargeToDecodeIsRefusedHoweverSmallItsFile() throws {
        let file = try png(width: 5001, height: 5000)
        XCTAssertLessThan(file.count, ArtworkFile.maxBytes)
        XCTAssertNil(ArtworkFile.picture(from: file))
    }

    func testAFileThatIsNotAPictureIsRefused() {
        XCTAssertNil(ArtworkFile.picture(from: Data("<html>Not found</html>".utf8)))
        XCTAssertNil(ArtworkFile.picture(from: Data()))
    }

    func testAnAddressThatIsNotHttpsIsRefused() async throws {
        let picture = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).png")
        try png(width: 10, height: 10).write(to: picture)
        defer { try? FileManager.default.removeItem(at: picture) }
        let fetched = await ArtworkFile.fetch(picture)
        XCTAssertNil(fetched)
    }

    func testAPictureKeptWithADownloadIsShownWithNoNetwork() async throws {
        let picture = try XCTUnwrap(ArtworkFile.picture(from: try png(width: 1000, height: 500)))
        let kept = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).artwork")
        try XCTUnwrap(ArtworkFile.jpeg(picture)).write(to: kept)
        defer { try? FileManager.default.removeItem(at: kept) }
        // Never fetched: it isn't https.
        let address = URL(string: "http://cdn.example.com/artwork.jpg")!
        let shown = await ArtworkFile.load(address, kept: kept)
        XCTAssertEqual(shown?.width, 1000)
        XCTAssertEqual(shown?.height, 500)
        let none = await ArtworkFile.load(address, kept: nil)
        XCTAssertNil(none)
    }

    /// A plain grey picture of this size, as a file.
    private func png(width: Int, height: Int) throws -> Data {
        let context = try XCTUnwrap(CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
        ))
        let image = try XCTUnwrap(context.makeImage())
        let data = NSMutableData()
        let file = try XCTUnwrap(CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(file, image, nil)
        XCTAssertTrue(CGImageDestinationFinalize(file))
        return data as Data
    }
}
