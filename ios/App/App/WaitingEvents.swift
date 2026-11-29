import Foundation

/// iOS wakes the app, or launches it, when its background downloads are
/// done, and gives it a handler to call once it has dealt with them. iOS may
/// suspend the app again after that. Whether the handler or the news comes
/// first isn't certain, as the session is made as soon as the app launches.
struct WaitingEvents {
    /// The longest, in seconds, that the handler can come after the news it goes with. News older than that is of
    /// something else: there may be some with no handler at all.
    private static let longestApart: TimeInterval = 10

    private var handlers: [() -> Void] = []
    private var deliveredAt: Date?

    /// iOS has given the app a handler. Returns those to call now.
    mutating func given(_ handler: @escaping () -> Void, at date: Date = Date()) -> [() -> Void] {
        handlers.append(handler)
        guard let deliveredAt, abs(date.timeIntervalSince(deliveredAt)) <= Self.longestApart else { return [] }
        return take()
    }

    /// All that had happened has now been dealt with. Returns the handlers to call now.
    mutating func delivered(at date: Date = Date()) -> [() -> Void] {
        guard handlers.isEmpty else { return take() }
        deliveredAt = date
        return []
    }

    private mutating func take() -> [() -> Void] {
        defer {
            handlers = []
            deliveredAt = nil
        }
        return handlers
    }
}
