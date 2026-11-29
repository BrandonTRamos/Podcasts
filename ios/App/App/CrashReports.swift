import Foundation
import MetricKit

/// Writes a line in the playback log for each report from iOS that a run of
/// the app crashed or used too much memory.
///
/// iOS doesn't report each time, and when it does it may be long after. None
/// has been seen on the owner's iPhone yet, so no report doesn't mean no
/// crash. iOS has no report of one app being closed by its user, or ended for
/// another's sake.
///
/// Only codes are written. The rest of a report can hold any text.
@MainActor
final class CrashReports {
    /// Apple says to have one, for as long as the app runs, from its launch. Two would each get only some reports.
    private let manager = MetricManager()

    func start() {
        let manager = manager
        Task {
            for await report in manager.diagnosticReports { Self.record(report) }
        }
    }

    private static func record(_ report: DiagnosticReport) {
        let environment = report.environment
        func write(_ what: StaticString, _ details: LogDetails = [:]) {
            PlaybackLog.shared.reported(
                what, process: environment.pid, build: environment.applicationBuildVersion, during: report.timeRange,
                details
            )
        }
        switch report.result {
        case .crash(let crash):
            var details: LogDetails = ["why": name(of: crash.terminationCategory)]
            if let type = crash.exceptionType { details.add("exception", .whole(type)) }
            if let code = crash.exceptionCode { details.add("code", .whole(Int(clamping: code))) }
            if let signal = crash.signal { details.add("signal", .whole(signal)) }
            write("iOS reports that the app crashed", details)
        case .memoryException:
            write("iOS reports that it ended the app for using too much memory")
        default:
            break
        }
    }

    private static func name(of category: CrashDiagnostic.TerminationCategory?) -> LogValue {
        guard let category else { return "unknown" }
        switch category {
        case .badAccess: return "bad-access"
        case .abnormal: return "abnormal"
        case .illegalInstruction: return "illegal-instruction"
        case .watchdog: return "watchdog"
        case .taskTimeout: return "background-task-timeout"
        case .fileLock: return "file-lock"
        default: return "other"
        }
    }
}
