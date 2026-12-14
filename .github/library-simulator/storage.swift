    #if !targetEnvironment(simulator)
    #error("Test storage is simulator-only")
    #endif
    private static func file(_ query: [String: Any]) -> URL {
        URL.applicationSupportDirectory.appending(path: query[kSecAttrService as String] as! String)
    }

    private static func put(_ query: [String: Any], _ value: [String: Any]) -> OSStatus {
        do {
            let bytes = value[kSecValueData as String] as! Data
            let message = String(decoding: bytes, as: UTF8.self)
            if message.hasPrefix("fixture:") {
                let output = URL.applicationSupportDirectory.appending(path: "fixture-result")
                try Data(message.dropFirst(8).utf8).write(to: output, options: .atomic)
            } else {
                try bytes.write(to: file(query), options: .atomic)
            }
            return errSecSuccess
        } catch { return errSecInternalError }
    }

    static let phone = Keychain(read: { query in
        do { return (errSecSuccess, try Data(contentsOf: file(query))) }
        catch CocoaError.fileReadNoSuchFile { return (errSecItemNotFound, nil) }
        catch { return (errSecInternalError, nil) }
    }, update: { put($0, $1) }, add: { put($0, $0) })
