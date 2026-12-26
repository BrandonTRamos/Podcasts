import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Only immutable recording metadata travels with the engine, never the Listener's credentials.
struct PreparedManifest: Codable, Equatable, Sendable {
    struct Interval: Codable, Equatable, Sendable {
        let start: Double
        let end: Double
    }
    let version: Int
    let recordingId: String
    let digest: String
    let objectVersion: String
    let size: Int64
    let format: String
    let durationSeconds: Double
    let analysisVersion: String
    let intervals: [Interval]

    /// Legacy Astra pins carry individual qualified spots but no gap labels.
    /// From v7 on the worker already joined every unprotected short gap.
    /// Never rewrite the intervals used for download receipts or grant renewal.
    var playbackIntervals: [Interval] {
        let legacy = (1...6).contains { analysisVersion == "astra-6.3-v\($0)" }

        var groups = [Interval]()
        for interval in intervals {
            if let last = groups.last, interval.start <= last.end || (legacy && interval.start <= (last.end + 2).nextUp) {
                groups[groups.count - 1] = Interval(start: last.start, end: max(last.end, interval.end))
            } else {
                groups.append(interval)
            }
        }
        return groups
    }

    var valid: Bool {
        guard version == 1, size > 0, durationSeconds > 0,
              !recordingId.isEmpty, !objectVersion.isEmpty, digest.count == 64,
              let container = RangeAudioFormat(rawValue: format), container != .m4b else { return false }
        var end = 0.0
        for interval in intervals {
            guard end <= interval.start, interval.start < interval.end, interval.end <= durationSeconds else {
                return false
            }
            end = interval.end
        }
        return true
    }
}

struct PreparedGrant: Sendable {
    let manifest: PreparedManifest
    let url: URL
    let expiresAt: TimeInterval

    var usable: Bool {
        url.scheme == "https" && url.host != nil && expiresAt > Date().timeIntervalSince1970 && manifest.valid
    }
}

typealias PreparedRequest = @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)

/// The current account supplies the grant request. A new credential for the same account
/// can renew an existing stream. Clearing access invalidates even in-flight replies.
@MainActor
final class PreparedAccess {
    typealias Lookup = @MainActor (String, PreparedManifest?) async throws -> PreparedGrant?
    private var revision = 0
    private var credentials: PreparedSession?
    var lookup: Lookup? {
        didSet {
            if lookup == nil {
                revision += 1
                credentials?.invalidate()
                credentials = nil
            }
        }
    }

    private var send: PreparedRequest = PreparedHTTP.send

    func configure(endpoint: URL, token: String, owner: String,
                   readSession: @escaping @MainActor () async throws -> String?,
                   now: @escaping @MainActor () -> TimeInterval = { Date().timeIntervalSince1970 },
                   send: @escaping PreparedRequest = PreparedHTTP.send) {
        guard let session = PreparedSession(endpoint: endpoint, owner: owner, token: token, read: readSession,
                                            now: now, send: send) else { lookup = nil; return }
        if let credentials, !session.sameLogin(as: credentials) { lookup = nil }
        credentials?.invalidate()
        self.send = send
        credentials = session
        let configured = revision
        lookup = { [weak self] id, pin in
            var variables = ["episodeId": id]
            if let pin {
                variables["recordingId"] = pin.recordingId
                variables["digest"] = pin.digest
                variables["objectVersion"] = pin.objectVersion
            }
            let query = """
                query Stream($episodeId:String!, $recordingId:String, $digest:String, $objectVersion:String) {
                  preparedPlayback(episodeId:$episodeId, recordingId:$recordingId, digest:$digest, objectVersion:$objectVersion)
                }
                """
            var request = URLRequest(url: endpoint, timeoutInterval: pin == nil ? 2 : 8)
            request.httpMethod = "POST"
            // A foreground eligibility check can renew the same login while the Keychain or Cognito is busy.
            let result = try? await session.accessToken()
            guard let self, self.revision == configured, let active = self.credentials else { return nil }
            let token = session === active ? result : try await active.accessToken()
            guard let token, self.credentials === active, !Task.isCancelled else { return nil }
            request.setValue(token, forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: ["query": query, "variables": variables])
            let (data, response) = try await send(request)
            guard response.statusCode == 200,
                  let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  result["errors"] == nil, let fields = result["data"] as? [String: Any],
                  let value = fields["preparedPlayback"] as? String else { return nil }
            struct Link: Decodable { let url: URL; let expiresAt: TimeInterval }
            let bytes = Data(value.utf8)
            let link = try JSONDecoder().decode(Link.self, from: bytes)
            return PreparedGrant(manifest: try JSONDecoder().decode(PreparedManifest.self, from: bytes),
                                 url: link.url, expiresAt: link.expiresAt)
        }
    }

    func grant(for id: String, pin: PreparedManifest?) async -> PreparedGrant? {
        let session = revision
        guard let grant = try? await lookup?(id, pin), session == revision, grant.usable,
              pin == nil || pin == grant.manifest, !Task.isCancelled else { return nil }
        return grant
    }

    func open(_ id: String) async -> PreparedStream? {
        let session = revision
        guard let grant = await grant(for: id, pin: nil), session == revision else { return nil }
        let range: PreparedRequest = { [weak self, send] request in
            guard await self?.revision == session else { throw URLError(.userAuthenticationRequired) }
            let response = try await send(request)
            guard await self?.revision == session else { throw URLError(.userAuthenticationRequired) }
            return response
        }
        return PreparedStream(grant: grant, send: range) { [weak self] pin in
            guard let self, session == self.revision,
                  let renewed = try await self.lookup?(id, pin), session == self.revision else {
                throw URLError(.userAuthenticationRequired)
            }
            return renewed
        }
    }
}

actor PreparedStream {
    nonisolated let manifest: PreparedManifest
    private var grant: PreparedGrant
    private let renew: @MainActor @Sendable (PreparedManifest) async throws -> PreparedGrant

    private let send: PreparedRequest
    init(grant: PreparedGrant, send: @escaping PreparedRequest, renew: @escaping @MainActor @Sendable (PreparedManifest) async throws -> PreparedGrant) {
        self.send = send
        self.grant = grant
        self.manifest = grant.manifest
        self.renew = renew
    }
}

extension PreparedStream {
    func refresh() async throws {
        let replacement = try await renew(manifest)
        try Task.checkCancellation()
        guard replacement.usable, replacement.manifest == manifest else {
            throw URLError(.userAuthenticationRequired)
        }
        grant = replacement
    }

    func read(_ range: Range<Int64>) async throws -> Data {
        guard !range.isEmpty, range.lowerBound >= 0, range.upperBound <= manifest.size else {
            throw URLError(.badServerResponse)
        }
        if grant.expiresAt <= Date().timeIntervalSince1970 + 10 { try await refresh() }
        try Task.checkCancellation()
        var request = URLRequest(url: grant.url)
        request.setValue("bytes=\(range.lowerBound)-\(range.upperBound - 1)", forHTTPHeaderField: "Range")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        let (bytes, http) = try await send(request)
        try Task.checkCancellation()
        guard http.statusCode == 206,
              http.value(forHTTPHeaderField: "x-amz-version-id") == manifest.objectVersion,
              HTTPContentRange.parse(http.value(forHTTPHeaderField: "Content-Range")) ==
              HTTPContentRange(start: range.lowerBound, end: range.upperBound - 1, totalLength: manifest.size),
              bytes.count == range.count else { throw URLError(.badServerResponse) }
        return bytes
    }
}

/// Credentials and signed requests never follow redirects or enter a persistent URL cache.
private final class PreparedHTTP: NSObject, URLSessionTaskDelegate {
    static let send: PreparedRequest = { request in
        let (bytes, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (bytes, http)
    }

    static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.timeoutIntervalForRequest = 15
        return URLSession(configuration: configuration, delegate: PreparedHTTP(), delegateQueue: nil)
    }()

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// Adapt the same version-checked reads used by AVFoundation to the progressive PCM cache.
/// Its URL is a format hint only. The cache never receives a signed URL or a credential.
extension PreparedStream: HTTPByteTransport {
    nonisolated var cacheURL: URL { URL(string: "https://prepared.invalid/audio.\(manifest.format.lowercased())")! }

    private final class Transfer: HTTPByteTask {
        let task: Task<Void, Never>
        init(_ task: Task<Void, Never>) { self.task = task }
        func cancel() { task.cancel() }
    }

    nonisolated func start(_ request: HTTPByteRequest, callbacks: HTTPByteTaskCallbacks) -> any HTTPByteTask {
        Transfer(Task {
            do {
                let size = manifest.size
                var offset = request.byteRange?.start ?? 0
                let end = min(request.byteRange?.end ?? (size - 1), size - 1)
                guard offset <= end else { throw URLError(.badServerResponse) }
                let range = request.byteRange.map { _ in HTTPContentRange(start: offset, end: end, totalLength: size) }
                guard let container = RangeAudioFormat(rawValue: manifest.format) else {
                    throw URLError(.cannotDecodeContentData)
                }
                let response = HTTPByteResponse(statusCode: range == nil ? 200 : 206, finalURL: cacheURL,
                    contentLength: end - offset + 1, contentRange: range, acceptsRanges: true, contentType: container.mimeType)
                var sentHeaders = false
                while offset <= end {
                    let next = offset + min(256 * 1024, end - offset + 1)
                    let bytes = try await read(offset..<next)
                    try Task.checkCancellation()
                    if !sentHeaders {
                        callbacks.onResponse(response)
                        sentHeaders = true
                    }
                    callbacks.onData(bytes)
                    offset = next
                }
                callbacks.onComplete(nil)
            } catch {
                callbacks.onComplete(Task.isCancelled ? URLError(.cancelled) : error)
            }
        })
    }
}
