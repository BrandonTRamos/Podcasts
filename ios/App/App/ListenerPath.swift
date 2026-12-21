import Foundation

private let listenerHexDigits: [UInt8] = Array("0123456789abcdef".utf8)

/// A single component on a case-insensitive file system. Existing download
/// indexes and shelf caches rely on this exact lowercase UTF-8 encoding.
func listenerPathComponent(_ listenerId: String) -> String {
    let utf8 = listenerId.utf8
    var out: [UInt8] = []
    out.reserveCapacity(utf8.count * 2)
    for byte in utf8 {
        out.append(listenerHexDigits[Int(byte >> 4)])
        out.append(listenerHexDigits[Int(byte & 0x0F)])
    }
    return String(decoding: out, as: UTF8.self)
}
