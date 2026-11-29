import Foundation
import UniformTypeIdentifiers

/// What a host answered a download with. iOS stores whatever it is sent, so a
/// "not found" page is a finished download too, until this says otherwise.
struct DownloadAnswer {
    enum Verdict: Equatable {
        /// This is the episode's file, whole. Its name is to end in this: the player goes by that to tell what it holds.
        case whole(ending: String)
        /// It isn't the file: the host doesn't have it, or won't send it.
        case notTheFile
        /// Less than the host said there was, or nothing to go on from. It has to be fetched afresh.
        case startAgain
        /// More than the host said there was.
        case tooLong
    }

    let status: Int
    /// The type it says that the file is.
    let type: String?
    /// Where it came from in the end, after any redirects.
    let address: URL?
    /// How long the whole file is, in bytes, if it says.
    let total: Int64?

    init(status: Int, type: String?, address: URL?, total: Int64?) {
        self.status = status
        self.type = type
        self.address = address
        self.total = total
    }

    init(_ response: HTTPURLResponse) {
        self.init(
            status: response.statusCode, type: response.mimeType, address: response.url,
            total: Self.total(
                status: response.statusCode, range: response.value(forHTTPHeaderField: "Content-Range"),
                length: response.value(forHTTPHeaderField: "Content-Length"),
                encoding: response.value(forHTTPHeaderField: "Content-Encoding")
            )
        )
    }

    /// How long the whole file is. The answer to a resumed download is of the rest alone, so only its range says. The
    /// length of one that was compressed on its way isn't the file's.
    static func total(status: Int, range: String?, length: String?, encoding: String?) -> Int64? {
        if status == 206 {
            return range?.split(separator: "/").last.flatMap { Int64($0.trimmingCharacters(in: .whitespaces)) }
        }
        guard encoding == nil || encoding?.lowercased() == "identity" else { return nil }
        return length.flatMap { Int64($0.trimmingCharacters(in: .whitespaces)) }
    }

    /// What to make of it, now that what it sent is stored, at this size.
    func verdict(size: Int64) -> Verdict {
        // There is nothing past what had been fetched, so that is of some other file.
        if status == 416 { return .startAgain }
        guard status == 200 || status == 206, size > 0, !isPage else { return .notTheFile }
        if let total, size < total { return .startAgain }
        if let total, size > total { return .tooLong }
        return .whole(ending: ending)
    }

    /// Audio can come as almost any type, so only what can't be audio is refused.
    private var isPage: Bool {
        guard let type = type?.lowercased() else { return false }
        return ["text/html", "application/xhtml+xml", "application/json"].contains(type)
    }

    private var ending: String {
        let told = type.flatMap { UTType(mimeType: $0) }
        let named = address.flatMap { UTType(filenameExtension: $0.pathExtension) }
        let audio = [told, named].compactMap { $0 }.first { $0.conforms(to: .audiovisualContent) }
        return audio?.preferredFilenameExtension ?? "mp3"
    }
}
