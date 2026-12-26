import CryptoKit
import Foundation

struct DownloadCopy {
    let url: URL
    let manifest: PreparedManifest?
}

/// A receipt for a verified, immutable file in the Listener's private directory.
/// Check the inode and change time on every read, including after relaunch, without
/// hashing every downloaded episode on the player's main-thread path.
struct PreparedFile: Codable, Equatable {
    let episode: String
    let manifestDigest: Data
    let inode: UInt64
    let changed: Int
    let nanoseconds: Int

    init?(_ file: URL, episode: String, manifest: PreparedManifest) {
        var info = stat()
        guard manifest.valid, lstat(file.path, &info) == 0,
              info.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG), info.st_size == manifest.size else { return nil }
        self.episode = episode
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let metadata = try? encoder.encode(manifest) else { return nil }
        manifestDigest = Data(SHA256.hash(data: metadata))
        inode = UInt64(info.st_ino)
        changed = info.st_ctimespec.tv_sec
        nanoseconds = info.st_ctimespec.tv_nsec
    }
}

extension Download {
    func matchesReceipt(_ file: URL) -> Bool {
        guard let pin = prepared, let verified, self.file == "\(name).\(pin.format.lowercased())" else { return false }
        return verified == PreparedFile(file, episode: wanted.episode, manifest: pin)
    }

    /// A receipt binds the episode and manifest, even if iOS migrated the file.
    /// Only launch reconciliation may refresh the filesystem portion, after a
    /// full digest check with the same regular file on both sides of the read.
    func refreshedReceipt(in folder: URL, protect: (URL) -> Void) -> PreparedFile? {
        guard state == .downloaded, isRemoved != true, let pin = prepared, let old = verified,
              let file, UUID(uuidString: name) != nil, file == "\(name).\(pin.format.lowercased())",
              bytes == pin.size, old.episode == wanted.episode else { return nil }
        let url = folder.appending(path: file)
        func receipt() -> PreparedFile? { PreparedFile(url, episode: wanted.episode, manifest: pin) }
        guard let current = receipt(), current != old, current.manifestDigest == old.manifestDigest else { return nil }
        protect(url)
        guard let before = receipt(), pin.verifies(url, size: bytes), receipt() == before else { return nil }
        return before
    }
}

extension PreparedManifest {
    /// URLSession supplies the assembled file, including the prefix on a resumed response.
    func verifies(_ file: URL, size: Int64) -> Bool {
        guard valid, self.size == size, let handle = try? FileHandle(forReadingFrom: file) else { return false }
        defer { try? handle.close() }
        do {
            var hash = SHA256()
            while let chunk = try handle.read(upToCount: 256 * 1024), !chunk.isEmpty {
                hash.update(data: chunk)
            }
            return hash.finalize().map { String(format: "%02x", $0) }.joined() == digest
        } catch {
            return false
        }
    }
}

/// The grant and any URLSession resume blob may contain signed URLs. Keep them
/// only in the active store's memory. After process death, renew the pin and
/// start at byte zero if iOS no longer has a running task.
struct PreparedResume {
    let grant: PreparedGrant
    var data: Data?

    func resume(_ next: PreparedGrant) -> Data? {
        guard grant.usable, grant.manifest == next.manifest else { return nil }
        return data
    }
}

struct PodcastRequest {
    let id = UUID()
    let owner: String
    let wanted: Download.Wanted
    let previous: DownloadTask?
    let interrupted: Bool
    let pin: PreparedManifest?

    @MainActor
    func resolve(using access: PreparedAccess) async -> PreparedGrant? {
        if interrupted && pin == nil { return nil } // Keep an ordinary transfer ordinary.
        return await access.grant(for: wanted.episode, pin: pin)
    }
}

extension DownloadLibraries {
    func remove(_ episode: String) throws -> DownloadStore.Removal? {
        pending[episode] = nil
        return try active?.remove(episode)
    }

    /// Start lookup without holding the serial queue. A removal, rebind or newer
    /// request invalidates the result even if the same episode ID is selected again.
    func request(_ wanted: Download.Wanted) throws -> PodcastRequest? {
        guard let active, let owner else { return nil }
        let previous = try active.downloads().first { $0.wanted.episode == wanted.episode }
        if let previous, previous.state == .downloading || active.verifiedFile(of: previous) != nil { return nil }
        let interrupted = previous?.state == .interrupted
        let request = PodcastRequest(owner: owner, wanted: wanted, previous: previous?.task,
                                     interrupted: interrupted, pin: interrupted ? previous?.prepared : nil)
        pending[wanted.episode] = request.id
        return request
    }

    func startPodcast(_ request: PodcastRequest, grant: PreparedGrant?) throws
        -> (transfer: DownloadTransfer, address: URL, resumeData: Data?)? {
        let wanted = request.wanted
        guard let library, let active, pending[wanted.episode] == request.id else { return nil }
        pending[wanted.episode] = nil
        let previous = try active.downloads().first { $0.wanted.episode == wanted.episode }
        guard previous?.task == request.previous else { return nil }
        if let pin = request.pin, grant?.manifest != pin || grant?.usable != true {
            if let previous { active.renewalUnavailable(previous) }
            return nil
        }
        guard grant?.usable != false else { return nil }
        guard let start = try active.start(wanted, prepared: grant) else { return nil }
        return (DownloadTransfer(library, start.task), grant?.url ?? wanted.address, start.resumeData)
    }
}
