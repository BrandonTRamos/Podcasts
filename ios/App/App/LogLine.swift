import Foundation

/// A value in a line of the playback log, which can't hold an address: the
/// log is copied out to be read, and an episode's address can hold the
/// listener's own key.
///
/// Addresses are never looked for and taken out, as one could be missed. Each
/// value is instead made from something that can't hold one. A word has to be
/// written out in the code: given any other `String`, it doesn't compile.
enum LogValue: ExpressibleByStringLiteral, ExpressibleByBooleanLiteral, ExpressibleByIntegerLiteral {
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

    init(stringLiteral value: StaticString) { self = .word(value) }
    init(booleanLiteral value: Bool) { self = .flag(value) }
    init(integerLiteral value: Int) { self = .whole(value) }

    var text: String {
        switch self {
        case .word(let word): return "\(word)"
        case .whole(let number): return String(number)
        case .flag(let flag): return String(flag)
        case .number(let number): return number.isFinite ? String(format: "%.2f", number) : "unknown"
        case .seconds(let seconds): return seconds.isFinite ? String(format: "%.1f", seconds) : "unknown"
        // As JavaScript stamps a line: month, day and time (UTC).
        case .time(let date):
            return String(date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)).dropFirst(5).dropLast())
        case .failure(let failure): return failure.summary
        case .name(let name): return matches(name, "[A-Za-z0-9_+-]{1,80}") ? name : "other"
        case .version(let version): return matches(version, "[0-9]{1,9}([.][0-9]{1,9}){0,2}") ? version : "other"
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
        id.map { matches($0, "[A-Za-z0-9_-]{1,64}(:[0-9a-f]{32})?") ? $0 : "unrecognised" }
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

private func matches(_ text: String, _ pattern: String) -> Bool {
    text.range(of: "\\A(?:\(pattern))\\z", options: .regularExpression) != nil
}
