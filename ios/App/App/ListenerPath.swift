import Foundation

/// A single component on a case-insensitive file system. Existing download
/// indexes and shelf caches rely on this exact lowercase UTF-8 encoding.
func listenerPathComponent(_ listenerId: String) -> String {
    listenerId.utf8.map { String(format: "%02x", $0) }.joined()
}
