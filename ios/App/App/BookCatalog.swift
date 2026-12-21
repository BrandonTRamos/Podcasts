import CryptoKit
import Foundation

struct CatalogBook: Codable {
    let id: String
    let title: String
    let author: String
    let duration: Double
    let edition: String
    let format: String
    let supported: Bool
    var downloadable: Bool?

    var forPlayer: [String: Any] {
        ["id": id, "title": title, "author": author, "duration": duration, "edition": edition,
         "format": format, "supported": supported]
    }
}

/// Keep server IDs native, separate from the public book. Never persist the expanded response.
struct BookCatalog: Codable {
    var books: [CatalogBook] = []
    var problem: BookProblem?
    struct Track: Codable {
        let file: String
        let length: Int64
        let chapters: [FoundChapter]?
    }
    var tracks: [String: Track]? = [:]
    var items: [String: String] = [:]

    /// The library list is minified even without minified=1. Read each page's files in one
    /// read-only batch so we can distinguish recordings without opening playback sessions.
    static func load(origin: BookOrigin, library: String, fetch: (URLRequest) async throws -> Data) async throws -> Self {
        struct Page: Decodable {
            struct Item: Decodable { let id, libraryId: String }
            let total: Int
            let results: [Item]
        }
        struct Batch: Decodable { let libraryItems: [ExpandedBook] }
        var catalog = Self()
        var page = 0
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()
        guard validID(library) else { throw BookProblem.invalid }
        while true {
            let request = try origin.request("/api/libraries/\(library)/items?limit=50&page=\(page)")
            let result = try decoder.decode(Page.self, from: await fetch(request))
            if result.total == 0 && result.results.isEmpty && page == 0 { return catalog }
            guard !result.results.isEmpty, result.results.allSatisfy({ $0.libraryId == library && validID($0.id) })
            else { throw BookProblem.unreachable }

            var batch = try origin.request("/api/items/batch/get")
            batch.httpMethod = "POST"
            batch.setValue("application/json", forHTTPHeaderField: "Content-Type")
            batch.httpBody = try encoder.encode(["libraryItemIds": result.results.map(\.id)])
            let details = try decoder.decode(Batch.self, from: await fetch(batch))
            var byID: [String: ExpandedBook] = [:]
            for item in details.libraryItems where item.libraryId == library && item.mediaType == "book" {
                byID[item.id] = item
            }
            for row in result.results {
                guard let item = byID[row.id] else { throw BookProblem.unreachable }
                let book = item.recording(origin: origin)
                guard catalog.items[book.id] == nil else { throw BookProblem.unreachable }
                catalog.items[book.id] = row.id
                catalog.books.append(book)
                if book.supported, let tracks = item.media.tracks, tracks.count == 1,
                   let path = tracks.first?.contentUrl,
                   let file = path.split(separator: "/").last.map(String.init), validID(file),
                   path == "/api/items/\(row.id)/file/\(file)",
                   let size = item.media.audioFiles?.first(where: { $0.exclude != true })?.metadata?.size, size > 0 {
                    catalog.tracks?[book.id] = Track(file: file, length: size, chapters: item.media.chapters?.markers)
                }
            }
            if catalog.books.count == result.total { return catalog }
            guard catalog.books.count < result.total else { throw BookProblem.unreachable }
            page += 1
        }
    }

    private static func validID(_ value: String) -> Bool {
        !value.isEmpty && value.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }
}

private struct ExpandedBook: Decodable {
    struct Media: Decodable {
        struct Metadata: Decodable {
            let title, authorName, narratorName, publisher, publishedYear, subtitle: String?
            let abridged: Bool?
        }
        struct File: Decodable {
            struct Info: Decodable {
                let ext: String?
                let size: Int64?
            }
            let metadata: Info?
            let codec: String?
            let exclude, isProtected: Bool?
        }
        // Bad chapter metadata must not prevent loading the recording or the rest of its page.
        struct Chapters: Decodable {
            private enum Field: String, CodingKey { case start, title }
            var markers: [FoundChapter] = []

            init(from decoder: Decoder) throws {
                guard var list = try? decoder.unkeyedContainer() else { return }
                while !list.isAtEnd {
                    let entry = try list.superDecoder()
                    guard let fields = try? entry.container(keyedBy: Field.self),
                          let start = try? fields.decode(Double.self, forKey: .start), start.isFinite, start >= 0
                    else { continue }
                    let title = try? fields.decode(String.self, forKey: .title)
                    markers.append(FoundChapter(start: start, title: title))
                }
            }
        }
        let chapters: Chapters?
        let metadata: Metadata
        let duration: Double?
        struct Track: Decodable { let contentUrl: String? }
        let tracks: [Track]?
        let audioFiles: [File]?
    }
    let id, libraryId, mediaType: String
    let isMissing, isInvalid: Bool?
    let media: Media

    func recording(origin: BookOrigin) -> CatalogBook {
        // Item IDs are unique across libraries on the same server.
        let key = Data(("audiobookshelf\n" + origin.address + "\n" + id).utf8)
        let bookID = hexLowercase(SHA256.hash(data: key))
        let files = (media.audioFiles ?? []).filter { $0.exclude != true }
        let ext = files.first?.metadata?.ext?.trimmingCharacters(in: CharacterSet(charactersIn: ".")).uppercased() ?? ""
        let codec = files.first?.codec?.lowercased()
        let format = files.count == 1 ? (ext.isEmpty ? "Unknown format" : ext) : "\(files.count) files"
        let supported = files.count == 1 && files.first?.isProtected != true && isMissing != true && isInvalid != true &&
            ((ext == "MP3" && codec == "mp3") || (["M4B", "M4A"].contains(ext) && codec == "aac"))
        let info = media.metadata
        let edition = [info.subtitle, info.narratorName.flatMap { $0.isEmpty ? nil : "Read by " + $0 },
                       info.publisher, info.publishedYear, info.abridged.map { $0 ? "Abridged" : "Unabridged" }]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        return CatalogBook(id: bookID, title: info.title?.nonBlank ?? "Untitled book",
                           author: info.authorName?.nonBlank ?? "Unknown author", duration: max(0, media.duration ?? 0),
                           edition: edition, format: format, supported: supported)
    }
}

private extension String {
    var nonBlank: String? { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : self }
}

private let hexDigits: [UInt8] = Array("0123456789abcdef".utf8)

private func hexLowercase<S: Sequence>(_ bytes: S) -> String where S.Element == UInt8 {
    var out: [UInt8] = []
    out.reserveCapacity(64)
    for byte in bytes {
        out.append(hexDigits[Int(byte >> 4)])
        out.append(hexDigits[Int(byte & 0x0F)])
    }
    return String(decoding: out, as: UTF8.self)
}
