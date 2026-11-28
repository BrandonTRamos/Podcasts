import Capacitor
import UIKit
import UniformTypeIdentifiers

/// What only ticket 02's test screen needs: one file stored on the phone, and
/// the native records. Delete this file with the test screen (see
/// `src/audioSpike/`), not the player.
@objc(AudioSpikePlugin)
public class AudioSpikePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioSpikePlugin"
    public let jsName = "AudioSpike"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startCheck", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readRecords", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearRecords", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "copy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "store", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStored", returnType: CAPPluginReturnPromise)
    ]

    /// The name alone: the folder's own path changes when the app is updated.
    private static let storedKey = "audioSpike.stored"
    private static let folder = URL.applicationSupportDirectory.appending(path: "audio-spike")
    /// Used on the main queue only.
    private var download: URLSessionDownloadTask?

    @objc func startCheck(_ call: CAPPluginCall) {
        AudioRecords.shared.write("check", ["label": call.getString("label") ?? ""])
        call.resolve()
    }

    @objc func readRecords(_ call: CAPPluginCall) {
        let records = AudioRecords.shared.read()
        call.resolve(["text": records.text, "failures": records.failures, "lastFailure": records.lastFailure ?? ""])
    }

    @objc func clearRecords(_ call: CAPPluginCall) {
        do {
            try AudioRecords.shared.clear()
            call.resolve()
        } catch {
            call.reject("The records could not be cleared", nil, error)
        }
    }

    @objc func copy(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        DispatchQueue.main.async {
            UIPasteboard.general.string = text
            call.resolve()
        }
    }

    /// Fetches a file, with the app open, in place of the one stored before. Answers once it is stored.
    @objc func store(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap({ URL(string: $0) }) else {
            call.reject("That address is not valid")
            return
        }
        DispatchQueue.main.async {
            guard self.download == nil else {
                call.reject("A file is being fetched already")
                return
            }
            let download = URLSession.shared.downloadTask(with: url) { file, response, error in
                // The file is gone once this returns.
                let outcome = Result { try Self.keep(file, response, error) }
                DispatchQueue.main.async {
                    self.download = nil
                    switch outcome {
                    case .success: call.resolve(self.stored())
                    case .failure(let error): call.reject("The file was not stored: \(error.localizedDescription)", nil, error)
                    }
                }
            }
            self.download = download
            download.resume()
        }
    }

    /// The stored file, if there is one, and how much of one being fetched has arrived.
    @objc func getStored(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.stored()) }
    }

    private func stored() -> [String: Any] {
        var stored: [String: Any] = [:]
        if let download {
            stored["received"] = download.countOfBytesReceived
            stored["expected"] = download.countOfBytesExpectedToReceive
        }
        if let name = UserDefaults.standard.string(forKey: Self.storedKey) {
            let file = Self.folder.appending(path: name)
            if let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize {
                stored["url"] = file.absoluteString
                stored["bytes"] = size
            }
        }
        return stored
    }

    private static func keep(_ fetched: URL?, _ response: URLResponse?, _ error: Error?) throws {
        if let error { throw error }
        guard let fetched, let response = response as? HTTPURLResponse, response.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        // The player goes by the name's ending to tell what a stored file holds.
        let type = response.mimeType.flatMap { UTType(mimeType: $0) }
        let isAudio = type?.conforms(to: .audiovisualContent) ?? false
        let ending = (isAudio ? type?.preferredFilenameExtension : response.url?.pathExtension) ?? ""
        let name = "\(UUID().uuidString).\(ending.isEmpty ? "mp3" : ending)"
        let files = FileManager.default
        try? files.removeItem(at: folder)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        var file = folder.appending(path: name)
        try files.moveItem(at: fetched, to: file)
        try files.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path
        )
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        try file.setResourceValues(attributes)
        UserDefaults.standard.set(name, forKey: storedKey)
    }
}
