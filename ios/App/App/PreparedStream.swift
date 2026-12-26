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
    /// These ranges have already been cut from the recording. The player uses
    /// them only to translate between the episode clock and the file clock.
    struct Timeline: Codable, Equatable, Sendable {
        let sourceDurationSeconds: Double
        let removed: [Interval]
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
    // Absent on v1, preserving the encoded form used by existing download receipts.
    private(set) var timeline: Timeline? = nil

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
        guard size > 0, durationSeconds.isFinite, durationSeconds > 0,
              !recordingId.isEmpty, !objectVersion.isEmpty, digest.count == 64,
              let container = RangeAudioFormat(rawValue: format), container != .m4b else { return false }
        switch version {
        case 1: guard timeline == nil else { return false }
        case 2: guard timeline != nil, intervals.isEmpty else { return false }
        default: return false
        }
        let original = timeline?.sourceDurationSeconds ?? durationSeconds
        guard original.isFinite, original > 0 else { return false }
        var end = 0.0
        var remaining = original
        for interval in timeline?.removed ?? intervals {
            guard end <= interval.start, interval.start < interval.end, interval.end <= original else {
                return false
            }
            end = interval.end
            remaining -= interval.end - interval.start
        }
        return timeline == nil || (remaining > 0 && abs(remaining - durationSeconds) <= 0.001)
    }

    /// Each removed range collapses to the point where the next word begins.
    /// Accumulate complete retained spans identically in both directions so
    /// fractional cut boundaries map back to the far side of the cut.
    func editedTime(forSource seconds: Double) -> Double {
        guard let timeline, seconds.isFinite else { return seconds }
        if seconds >= timeline.sourceDurationSeconds { return durationSeconds }
        var source = 0.0, file = 0.0
        for gap in timeline.removed {
            if seconds < gap.start { break }
            file += gap.start - source
            source = gap.end
            if source == timeline.sourceDurationSeconds { return durationSeconds }
        }
        return min(durationSeconds, file + max(0, seconds - source))
    }

    func sourceTime(forEdited seconds: Double) -> Double {
        guard let timeline, seconds.isFinite else { return seconds }
        if seconds >= durationSeconds { return timeline.sourceDurationSeconds }
        let position = max(0, seconds)
        var source = 0.0, file = 0.0
        for gap in timeline.removed {
            let next = file + (gap.start - source)
            if position < next { break }
            file = next
            source = gap.end
        }
        return min(timeline.sourceDurationSeconds, source + (position - file))
    }
}

/// Absolute offsets of every 64th audio packet, counted from the same object
/// as the grant. Keep this optional transport hint out of the immutable receipt.
struct PreparedMP3Index: Decodable, Sendable {
    let rate: Double
    let tagged: Bool
    let packets: Int64
    let offsets: [Int64]

    func valid(for manifest: PreparedManifest) -> Bool {
        guard manifest.format == "MP3", manifest.timeline != nil || !manifest.intervals.isEmpty,
              [32000, 44100, 48000].contains(rate),
              packets > 0, packets <= 64 * 16_384, offsets.count == Int((packets + 63) / 64),
              offsets.first.map({ $0 >= 0 }) == true, offsets.last.map({ $0 < manifest.size }) == true,
              zip(offsets, offsets.dropFirst()).allSatisfy({ $0 < $1 }) else { return false }
        return tagged || abs(Double(packets * 1152) / rate - manifest.durationSeconds) <= 1 / 16_000 + 1 / rate
    }

    /// Start at least one second early for the MP3 bit reservoir and decoder
    /// warmup. The ordinary PCM trim then lands exactly on the requested frame.
    func anchor(target: Int64, rate: Double, tagFrames: Int64?) -> (frame: Int64, offset: Int64)? {
        guard rate == self.rate, tagged == (tagFrames != nil) else { return nil }
        let tag = tagFrames ?? 0
        guard target >= Int64(rate) + tag, target - tag < packets * 1152 else { return nil }
        let slot = Int((target - tag - Int64(rate)) / (64 * 1152))
        return (Int64(slot) * 64 * 1152 + tag, offsets[slot])
    }
}

struct PreparedGrant: Sendable {
    let manifest: PreparedManifest
    let url: URL
    let expiresAt: TimeInterval
    var mp3Index: PreparedMP3Index?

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
    /// A preference change affects new selections, never renewals of pinned transfers.
    var preferEdited = true
    var canOpen: Bool { preferEdited && lookup != nil }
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
            struct Hints: Decodable { let mp3Index: PreparedMP3Index }
            let index = try? JSONDecoder().decode(Hints.self, from: bytes).mp3Index
            return PreparedGrant(manifest: try JSONDecoder().decode(PreparedManifest.self, from: bytes),
                                 url: link.url, expiresAt: link.expiresAt, mp3Index: index)
        }
    }

    func grant(for id: String, pin: PreparedManifest?) async -> PreparedGrant? {
        guard pin != nil || preferEdited else { return nil }
        let session = revision
        guard let grant = try? await lookup?(id, pin), session == revision, grant.usable,
              pin != nil || preferEdited,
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
    nonisolated let mp3Index: PreparedMP3Index?
    private var grant: PreparedGrant
    private let renew: @MainActor @Sendable (PreparedManifest) async throws -> PreparedGrant

    private let send: PreparedRequest
    init(grant: PreparedGrant, send: @escaping PreparedRequest, renew: @escaping @MainActor @Sendable (PreparedManifest) async throws -> PreparedGrant) {
        self.send = send
        self.grant = grant
        self.manifest = grant.manifest
        self.mp3Index = grant.mp3Index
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
