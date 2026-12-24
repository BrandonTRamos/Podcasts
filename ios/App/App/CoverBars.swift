import CoreGraphics
import Foundation

/// Trims the black bars that some cover files have at their sides, or at the top and bottom.
enum CoverBars {
    /// The cover without its bars. The same data if it has none, or isn't a picture.
    static func trimmed(_ cover: Data) -> Data {
        guard let decoded = ArtworkFile.picture(from: cover), let pixels = CoverPixels(decoded),
              let kept = pixels.insideBars, let picture = pixels.picture.cropping(to: kept) else { return cover }
        return ArtworkFile.jpeg(picture) ?? cover
    }
}

private struct CoverPixels {
    let picture: CGImage
    private let width: Int
    private let height: Int
    /// The brightest of each pixel's colors, a row at a time from the top.
    private let brightness: [UInt8]

    init?(_ decoded: CGImage) {
        width = decoded.width
        height = decoded.height
        guard let space = CGColorSpace(name: CGColorSpace.sRGB), let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { return nil }
        let whole = CGRect(x: 0, y: 0, width: width, height: height)
        // Anything transparent must not pass for black.
        context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
        context.fill(whole)
        context.draw(decoded, in: whole)
        guard let data = context.data, let picture = context.makeImage() else { return nil }
        self.picture = picture
        let bytes = data.assumingMemoryBound(to: UInt8.self)
        let count = width * height
        // The bytes are the context's, and Swift may let go of it after its last use.
        brightness = withExtendedLifetime(context) {
            (0..<count).map { max(bytes[$0 * 4], bytes[$0 * 4 + 1], bytes[$0 * 4 + 2]) }
        }
    }

    /// What is left without the bars, or nil if there are none, or if they are more than half of the picture.
    var insideBars: CGRect? {
        let sides = bars(lines: width, length: height) { column, row in brightness[row * width + column] }
        let ends = bars(lines: height, length: width) { row, column in brightness[row * width + column] }
        guard sides != nil || ends != nil else { return nil }
        let (left, right) = sides ?? (0, 0)
        let (top, bottom) = ends ?? (0, 0)
        let (keptWidth, keptHeight) = (width - left - right, height - top - bottom)
        guard keptWidth > 0, keptHeight > 0, keptWidth * keptHeight * 2 >= width * height else { return nil }
        return CGRect(x: left, y: top, width: keptWidth, height: keptHeight)
    }

    /// How many lines to take off at the start and at the end, or nil unless both have a bar and they match. The
    /// limits allow for the noise JPEG leaves in a bar.
    private func bars(lines: Int, length: Int, at pixel: (Int, Int) -> UInt8) -> (Int, Int)? {
        func isBlack(_ line: Int) -> Bool {
            var total = 0
            var bright = 0
            for place in 0..<length {
                let value = pixel(line, place)
                total += Int(value)
                if value > 40 { bright += 1 }
            }
            return total <= length * 20 && bright * 50 <= length
        }
        /// A bar ends at a straight edge. The margin of a black cover ends at a few letters, and is part of it.
        func isEdge(_ nearest: [Int]) -> Bool {
            nearest.contains { line in
                (0..<length).count(where: { pixel(line, $0) > 28 }) * 4 >= length
            }
        }
        guard let first = (0..<lines).first(where: { !isBlack($0) }),
              let last = (0..<lines).last(where: { !isBlack($0) }) else { return nil }
        let (start, end) = (first, lines - 1 - last)
        guard min(start, end) >= 2, abs(start - end) <= max(3, max(start, end) / 10),
              isEdge(Array(first..<min(first + 5, lines))), isEdge(Array(max(last - 4, 0)...last)) else { return nil }
        // Two lines are part bar, part picture: one from resizing, and one because JPEG shares color between lines.
        return (start + 2, end + 2)
    }
}
