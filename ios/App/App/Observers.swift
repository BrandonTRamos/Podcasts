import Foundation

/// Observes notifications for as long as the app runs.
@MainActor
final class Observers {
    private var tokens: [NSObjectProtocol] = []

    /// Calls `handle` on the main queue, with when the notification was posted, which can be some time before.
    func observe(
        _ name: Notification.Name, of object: Any? = nil,
        _ handle: @escaping @MainActor (Notification, Date) -> Void
    ) {
        tokens.append(
            NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { notification in
                let at = Date()
                DispatchQueue.main.async { handle(notification, at) }
            }
        )
    }
}
