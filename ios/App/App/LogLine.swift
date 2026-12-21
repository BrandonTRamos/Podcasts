import Foundation

/// A value in a line of the playback log, which can't hold an address: the
/// log is copied out to be read, and an episode's address can hold the
/// listener's own key.
///
/// Addresses are never looked for and taken out, as one could be missed. Each
/// value is instead made from something that can't hold one. A word has to be
/// written out in the code: given any other `String`, it doesn't compile.
enum LogValue: ExpressibleByStringLiteral {
    case word(StaticString)
    case whole(Int)
    case flag(Bool)
    /// To two decimal places.
    case number(Double)
    /// To one decimal place.
    case seconds(Double)
    case time(Date)
    /// Its codes, and never its text.
    case failure(Failure)
    /// A name that Apple gives something, such as an audio output. Anything but letters, digits, `_`, `+` and `-`
    /// makes it `other`. It isn't for anything from a feed, or that the listener typed.
    case name(String)
    /// Numbers and points, or else `other`.
    case version(String)
    /// A run's ID: up to eight letters and digits, or else `other`.
    case run(String)

    init(stringLiteral value: StaticString) { self = .word(value) }

    private static let isoStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

    var text: String {
        switch self {
        case .word(let word): return "\(word)"
        case .whole(let number): return String(number)
        case .flag(let flag): return String(flag)
        case .number(let number): return number.isFinite ? String(format: "%.2f", number) : "unknown"
        case .seconds(let seconds): return seconds.isFinite ? String(format: "%.1f", seconds) : "unknown"
        // As JavaScript stamps a line: month, day and time (UTC).
        case .time(let date):
            return String(date.formatted(Self.isoStyle).dropFirst(5).dropLast())
        case .failure(let failure): return failure.summary
        case .name(let name): return isValidLogName(name) ? name : "other"
        case .version(let version): return isValidLogVersion(version) ? version : "other"
        case .run(let id): return isValidRunId(id) ? id : "other"
        }
    }
}

/// What a line says after its first words: names and their values, in the order given. `["by": "app", "t": .seconds(5)]`
struct LogDetails: ExpressibleByDictionaryLiteral {
    private var items: [(StaticString, LogValue)]

    init(dictionaryLiteral elements: (StaticString, LogValue)...) { items = elements }

    mutating func add(_ name: StaticString, _ value: LogValue) { items.append((name, value)) }

    static func + (first: LogDetails, second: LogDetails) -> LogDetails {
        var all = first
        all.items += second.items
        return all
    }

    var text: String { items.map { " \($0.0)=\($0.1.text)" }.joined() }
}

/// How a line names an episode: by TinCan's own ID for it (`episodeId` in
/// `storeEpisodes.ts`). A feed's ID for one can be its address.
enum EpisodeName {
    static func inLog(_ id: String?) -> String? {
        id.map { isValidEpisodeId($0) ? $0 : "unrecognised" }
    }
}

/// Which episode was loaded when, as a line can be written some time after
/// what it is about, when another has been loaded.
struct LoadedEpisodes {
    private static let most = 10
    /// The longest that something is told of late. Any longer, and the phone's clock has been put back.
    private static let latest: TimeInterval = 10
    private var changes: [(at: Date, episode: String?)] = []

    mutating func changed(to episode: String?, at: Date) {
        changes.append((at, episode))
        if changes.count > Self.most { changes.removeFirst() }
    }

    func episode(at date: Date) -> String? {
        guard let last = changes.last else { return nil }
        if last.at.timeIntervalSince(date) > Self.latest { return last.episode }
        return changes.last { $0.at <= date }?.episode
    }
}

private func isAsciiLetter(_ byte: UInt8) -> Bool {
    (byte >= 0x41 && byte <= 0x5A) || (byte >= 0x61 && byte <= 0x7A)
}

private func isAsciiDigit(_ byte: UInt8) -> Bool {
    byte >= 0x30 && byte <= 0x39
}

private func isLowerHex(_ byte: UInt8) -> Bool {
    isAsciiDigit(byte) || (byte >= 0x61 && byte <= 0x66)
}

/// Exact equivalent of `\A[A-Za-z0-9_+-]{1,80}\z`.
private func isValidLogName(_ text: String) -> Bool {
    let utf8 = text.utf8
    guard !utf8.isEmpty && utf8.count <= 80 else { return false }
    return utf8.allSatisfy { byte in
        isAsciiLetter(byte) || isAsciiDigit(byte) || byte == 0x5F || byte == 0x2B || byte == 0x2D
    }
}

/// Exact equivalent of `\A[0-9]{1,9}([.][0-9]{1,9}){0,2}\z`.
private func isValidLogVersion(_ text: String) -> Bool {
    let utf8 = text.utf8
    guard !utf8.isEmpty else { return false }
    var segments = 1
    var digits = 0
    for byte in utf8 {
        if byte == 0x2E { // '.'
            guard digits >= 1 && segments < 3 else { return false }
            segments += 1
            digits = 0
        } else if isAsciiDigit(byte) {
            digits += 1
            guard digits <= 9 else { return false }
        } else {
            return false
        }
    }
    return digits >= 1
}

/// Exact equivalent of `\A[A-Za-z0-9]{1,8}\z`.
private func isValidRunId(_ text: String) -> Bool {
    let utf8 = text.utf8
    guard !utf8.isEmpty && utf8.count <= 8 else { return false }
    return utf8.allSatisfy { isAsciiLetter($0) || isAsciiDigit($0) }
}

/// Exact equivalent of `\A[A-Za-z0-9_-]{1,64}(:[0-9a-f]{32})?\z`.
private func isValidEpisodeId(_ text: String) -> Bool {
    let utf8 = text.utf8
    guard !utf8.isEmpty else { return false }
    var prefixCount = 0
    var suffixCount = 0
    var seenColon = false
    for byte in utf8 {
        if !seenColon {
            if byte == 0x3A { // ':'
                guard prefixCount >= 1 else { return false }
                seenColon = true
            } else if isAsciiLetter(byte) || isAsciiDigit(byte) || byte == 0x5F || byte == 0x2D {
                prefixCount += 1
                guard prefixCount <= 64 else { return false }
            } else {
                return false
            }
        } else {
            guard isLowerHex(byte) else { return false }
            suffixCount += 1
            guard suffixCount <= 32 else { return false }
        }
    }
    return seenColon ? suffixCount == 32 : prefixCount >= 1
}
