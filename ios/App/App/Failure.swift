import Foundation

/// What can be told of why a file could not be loaded or played on.
struct Failure {
    /// The network was at fault, not the file: the same file may well load later.
    let isNetwork: Bool
    /// Its domain and code, then those of each error behind it. Unlike an
    /// error's own text, this never holds an address.
    let summary: String

    init(_ error: Error?) {
        var errors: [NSError] = []
        var next = error as NSError?
        while let error = next, errors.count < 5 {
            errors.append(error)
            next = error.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        isNetwork = errors.contains { $0.domain == NSURLErrorDomain && Self.networkCodes.contains($0.code) }
        summary = errors.isEmpty ? "no reason given" : errors.map { "\($0.domain) \($0.code)" }.joined(separator: " < ")
    }

    private static let networkCodes: Set<Int> = [
        NSURLErrorTimedOut, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost,
        NSURLErrorDNSLookupFailed, NSURLErrorNotConnectedToInternet, NSURLErrorInternationalRoamingOff,
        NSURLErrorCallIsActive, NSURLErrorDataNotAllowed
    ]
}
