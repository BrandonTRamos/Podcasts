import XCTest

/// The runner that the simulator is on. The simulator shares its network, so a
/// flow reaches a server that the job started there at the runner's own address.
enum Runner {
    /// The address of the job's server, from `TEST_RUNNER_TINCAN_SERVER` in the
    /// job (xcodebuild passes it on without `TEST_RUNNER_`).
    static func server(file: StaticString = #filePath, line: UInt = #line) throws -> URL {
        let address = ProcessInfo.processInfo.environment["TINCAN_SERVER"] ?? ""
        return try XCTUnwrap(URL(string: address), "No server on the runner: TEST_RUNNER_TINCAN_SERVER is not set", file: file, line: line)
    }

    /// What the job's server answers at `path`, as text. Throws if it can't be reached.
    static func ask(_ path: String, file: StaticString = #filePath, line: UInt = #line) throws -> String {
        try String(contentsOf: server(file: file, line: line).appending(path: path), encoding: .utf8)
    }
}
