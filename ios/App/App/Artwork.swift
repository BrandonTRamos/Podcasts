import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Which picture is shown for the episode loaded. Nothing waits for one, and
/// no episode is ever shown with another's. `LockScreen` does the fetching.
struct Artwork<Picture> {
    /// The loaded episode's picture, or nil while there is none.
    private(set) var picture: Picture?
    private var address: URL?
    private var isFetching = false

    /// The episode loaded has its picture at this address, or has none. Returns the address to fetch, if any.
    mutating func show(_ address: URL?) -> URL? {
        guard address != self.address else { return nil }
        self.address = address
        picture = nil
        isFetching = false
        return fetchMissing()
    }

    /// Returns the address to fetch if its picture is missing and isn't being fetched, as when a fetch has failed.
    mutating func fetchMissing() -> URL? {
        guard let address, picture == nil, !isFetching else { return nil }
        isFetching = true
        return address
    }

    /// What was fetched from this address, or nil if that failed. Returns whether there is a new picture to show:
    /// one for an episode that has been replaced since is not.
    mutating func fetched(_ picture: Picture?, from address: URL) -> Bool {
        guard address == self.address, self.picture == nil else { return false }
        isFetching = false
        self.picture = picture
        return picture != nil
    }
}

/// Fetches pictures. A publisher chooses them, so both the file and what it decodes to are limited.
enum ArtworkFile {
    static let maxBytes = 10_000_000
    /// A small file can hold a picture that takes hundreds of megabytes to decode.
    static let maxPixels = 25_000_000
    /// The longest side of the picture made from it, in pixels.
    static let longestSide = 1024

    /// A shared HTTP cache could replay a signed-out listener's picture.
    /// Offline pictures live alongside the listener's audio.
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForResource = 60
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        return URLSession(configuration: configuration)
    }()

    /// Fetches and decodes it off the main thread. Nil if it can't be shown, for any reason.
    static func fetch(_ address: URL) async -> CGImage? {
        guard address.scheme?.lowercased() == "https",
              let (bytes, response) = try? await session.bytes(from: address) else { return nil }
        guard (response as? HTTPURLResponse)?.statusCode == 200, response.expectedContentLength <= maxBytes else {
            bytes.task.cancel()
            return nil
        }
        var data = Data()
        do {
            for try await byte in bytes {
                guard data.count < maxBytes else {
                    bytes.task.cancel()
                    return nil
                }
                data.append(byte)
            }
        } catch {
            return nil
        }
        return picture(from: data)
    }

    /// The picture that was kept in this file, if any, or else fetched from its address.
    static func load(_ address: URL, kept: URL?) async -> CGImage? {
        if let kept, let data = try? Data(contentsOf: kept), let picture = picture(from: data) { return picture }
        return await fetch(address)
    }

    /// A file to keep this picture in. Made afresh, as the publisher's own can be far larger.
    static func jpeg(_ picture: CGImage) -> Data? {
        let data = NSMutableData()
        let type = UTType.jpeg.identifier as CFString
        guard let file = CGImageDestinationCreateWithData(data, type, 1, nil) else { return nil }
        CGImageDestinationAddImage(
            file, picture, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary
        )
        return CGImageDestinationFinalize(file) ? data as Data : nil
    }

    /// The picture in this file, no larger than it needs to be. It is decoded now, so that showing it later takes no
    /// time. Nil if it isn't a picture, or is too large.
    static func picture(from data: Data) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              width > 0, height > 0, width <= maxPixels / height else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: longestSide
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }
}
