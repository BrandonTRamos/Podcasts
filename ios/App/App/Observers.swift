import Foundation

/// Observes notifications for as long as the app runs.
@MainActor
final class Observers {
    private var tokens: [NSObjectProtocol] = []

    /// Calls `handle` on the main queue, with when the notification was posted, which can be some time before.
    ///
    /// `atOnce` is for what has to be dealt with in the order that iOS gave it, such as before a press on the lock
    /// screen that came after it. One posted on the main thread is then handled before that goes on. Don't use it
    /// for what the app's own calls can post, as `handle` would run in the middle of them.
    func observe(
        _ name: Notification.Name, of object: Any? = nil, atOnce: Bool = false,
        _ handle: @escaping @MainActor (Notification, Date) -> Void
    ) {
        tokens.append(
            NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { notification in
                let at = Date()
                if atOnce, Thread.isMainThread {
                    MainActor.assumeIsolated { handle(notification, at) }
                    return
                }
                DispatchQueue.main.async { handle(notification, at) }
            }
        )
    }
}
