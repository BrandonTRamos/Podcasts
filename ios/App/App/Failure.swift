#if os(iOS)
import AVFoundation
#endif
import Foundation

/// What can be told of why a file could not be loaded or played on.
struct Failure {
    /// The network was at fault, not the file: the same file may well load later.
    let isNetwork: Bool
    /// There was no room on the phone.
    let isOutOfSpace: Bool
    /// iOS restarted what plays audio. Apple says not to play again until the listener asks.
    let isRestart: Bool
    /// Its domain and code, then those of each error behind it. Unlike an
    /// error's own text, this never holds an address: a domain can be any
    /// text, so one that isn't Apple's is `other`.
    let summary: String

    init(_ error: Error?) {
        var errors: [NSError] = []
        var next = error as NSError?
        while let error = next, errors.count < 5 {
            errors.append(error)
            next = error.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        isNetwork = errors.contains { $0.domain == NSURLErrorDomain && Self.networkCodes.contains($0.code) }
        isOutOfSpace = errors.contains {
            ($0.domain == NSPOSIXErrorDomain && $0.code == Int(ENOSPC))
                || ($0.domain == NSCocoaErrorDomain && $0.code == NSFileWriteOutOfSpaceError)
        }
        isRestart = errors.contains { $0.domain == "AVFoundationErrorDomain" && $0.code == Self.mediaServicesWereReset }
        summary = errors.isEmpty ? "no reason given" : errors.map { "\(Self.named($0.domain)) \($0.code)" }.joined(separator: " < ")
    }

    #if os(iOS)
    private static let mediaServicesWereReset = AVError.Code.mediaServicesWereReset.rawValue
    #else
    /// Only for the tests, as macOS doesn't have it.
    private static let mediaServicesWereReset = -11819
    #endif

    private static func named(_ domain: String) -> String {
        domains.contains(domain) ? domain : "other"
    }

    private static let domains: Set<String> = [
        NSURLErrorDomain, NSCocoaErrorDomain, NSPOSIXErrorDomain, NSOSStatusErrorDomain, NSMachErrorDomain,
        "AVFoundationErrorDomain", "CoreMediaErrorDomain", "kCFErrorDomainCFNetwork",
        "com.apple.coreaudio.avfaudio"
    ]

    private static let networkCodes: Set<Int> = [
        NSURLErrorTimedOut, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost,
        NSURLErrorDNSLookupFailed, NSURLErrorNotConnectedToInternet, NSURLErrorInternationalRoamingOff,
        NSURLErrorCallIsActive, NSURLErrorDataNotAllowed
    ]
}
