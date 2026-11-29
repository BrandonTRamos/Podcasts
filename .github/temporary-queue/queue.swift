import AVFoundation

// What AVQueuePlayer does as it moves on, on the runner. Not part of the app.
setvbuf(stdout, nil, _IOLBF, 0)
var start = Date()
func log(_ text: String) { print(String(format: "%7.3f ", Date().timeIntervalSince(start)) + text) }
func item(_ path: String) -> AVPlayerItem {
    let item = AVPlayerItem(url: URL(string: "http://127.0.0.1:8099" + path)!)
    item.audioTimePitchAlgorithm = .timeDomain
    return item
}
func wait(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
func time(_ seconds: Double) -> CMTime { CMTime(seconds: seconds, preferredTimescale: 1000) }

final class Run {
    let player = AVQueuePlayer()
    var names: [ObjectIdentifier: String] = [:]
    var observations: [NSKeyValueObservation] = []
    var tokens: [NSObjectProtocol] = []
    var timer: DispatchSourceTimer?
    var samples: [String: Int] = [:]
    var lowest: [String: Double] = [:]

    init(_ title: String, atEnd: AVPlayer.ActionAtItemEnd) {
        start = Date()
        print("\n=== \(title) (\(atEnd == .advance ? "advance" : "pause"))")
        player.actionAtItemEnd = atEnd
        observations = [
            player.observe(\.currentItem) { [unowned self] player, _ in
                log("currentItem -> \(self.name(player.currentItem)), rate \(player.rate), main \(Thread.isMainThread)")
            },
            player.observe(\.timeControlStatus) { player, _ in
                log("status -> \(["paused", "waiting", "playing"][player.timeControlStatus.rawValue]) rate \(player.rate) \(player.reasonForWaitingToPlay?.rawValue ?? "")")
            }
        ]
        for (name, label) in [
            (AVPlayerItem.didPlayToEndTimeNotification, "END"), (AVPlayerItem.failedToPlayToEndTimeNotification, "FAILED TO END"),
            (AVPlayer.rateDidChangeNotification, "rate changed")
        ] {
            tokens.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [unowned self] note in
                if let item = note.object as? AVPlayerItem {
                    guard self.names[ObjectIdentifier(item)] != nil else { return }
                    log("\(label) of \(self.name(item)) at \(item.currentTime().seconds), current \(self.name(self.player.currentItem)), main \(Thread.isMainThread)")
                } else if (note.object as? AVPlayer) === self.player {
                    log("\(label) to \(self.player.rate): \(note.userInfo?[AVPlayer.rateDidChangeReasonKey] ?? "no reason")")
                }
            })
        }
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: .milliseconds(5))
        timer.setEventHandler { [unowned self] in
            guard let item = self.player.currentItem, self.player.timeControlStatus == .playing else { return }
            let name = self.name(item)
            let now = item.currentTime().seconds
            self.lowest[name] = min(self.lowest[name] ?? .infinity, now)
            self.samples[name, default: 0] += 1
            if self.samples[name]! <= 3 || self.samples[name] == 100 { log("   \(name) playing at \(now) (sample \(self.samples[name]!))") }
        }
        timer.resume()
        self.timer = timer
    }

    func name(_ item: AVPlayerItem?) -> String { item.map { names[ObjectIdentifier($0)] ?? "?" } ?? "none" }

    func watch(_ item: AVPlayerItem, _ name: String, ready: ((AVPlayerItem) -> Void)? = nil) {
        names[ObjectIdentifier(item)] = name
        observations.append(item.observe(\.status) { [unowned self] item, _ in
            log("\(name) status \(["unknown", "ready", "failed"][item.status.rawValue]) at \(item.currentTime().seconds), length \(item.duration.seconds), current \(self.name(self.player.currentItem)), \(item.error.map { "\(($0 as NSError).domain) \(($0 as NSError).code)" } ?? "")")
            if item.status == .readyToPlay, let ready { DispatchQueue.main.async { ready(item) } }
        })
    }

    func show(_ label: String) {
        log("\(label): items \(player.items().map(name)), current \(name(player.currentItem)) at \(player.currentTime().seconds), rate \(player.rate)")
    }

    func finish() {
        show("finished")
        log("lowest places played: \(lowest)")
        timer?.cancel()
        tokens.forEach(NotificationCenter.default.removeObserver)
        observations = []
        player.pause()
        player.removeAllItems()
    }
}

func pair(_ title: String, _ atEnd: AVPlayer.ActionAtItemEnd, _ next: String, seekFirst: Double? = nil, seekReady: Double? = nil,
          first: String = "/fast/cbr-15.mp3", for seconds: Double = 24, rate: Float = 1, byHand: Bool = false) -> Run {
    let run = Run(title, atEnd: atEnd)
    let a = item(first), b = item(next)
    run.watch(a, "A")
    run.watch(b, "B") { b in
        log("   B now at \(b.currentTime().seconds)")
        guard let seekReady else { return }
        b.seek(to: time(seekReady), toleranceBefore: .zero, toleranceAfter: .zero) { finished in
            log("   B seek done \(finished), at \(b.currentTime().seconds), main \(Thread.isMainThread)")
        }
    }
    run.player.insert(a, after: nil)
    if let seekFirst {
        b.seek(to: time(seekFirst), toleranceBefore: .zero, toleranceAfter: .zero, completionHandler: nil)
        log("B after early seek at \(b.currentTime().seconds)")
    }
    run.player.defaultRate = rate
    run.player.play()
    run.player.insert(b, after: a)
    let token = NotificationCenter.default.addObserver(
        forName: AVPlayerItem.didPlayToEndTimeNotification, object: a, queue: nil
    ) { _ in
        guard byHand else { return }
        DispatchQueue.main.async {
            run.player.advanceToNextItem()
            run.show("moved on by hand")
            log("B is \(b.status.rawValue), at \(b.currentTime().seconds)")
            run.player.play()
        }
    }
    defer { NotificationCenter.default.removeObserver(token) }
    wait(seconds)
    return run
}


pair("21 steady, B moved before it is added, by hand", .pause, "/steady/cbr-600.mp3", seekFirst: 300, byHand: true).finish()
pair("22 steady, B moved before it is added", .advance, "/steady/cbr-600.mp3", seekFirst: 300).finish()
pair("23 3x, B moved before it is added", .advance, "/fast/cbr-600.mp3", seekFirst: 300, first: "/fast/cbr-60.mp3", for: 28, rate: 3).finish()
pair("24 3x, B moved before it is added, by hand", .pause, "/fast/cbr-600.mp3", seekFirst: 300, first: "/fast/cbr-60.mp3", for: 28, rate: 3, byHand: true).finish()
pair("25 slow, B moved before it is added", .advance, "/slow8/cbr-600.mp3", seekFirst: 300, for: 45).finish()
pair("26 slow, B moved before it is added, by hand", .pause, "/slow8/cbr-600.mp3", seekFirst: 300, for: 45, byHand: true).finish()
pair("27 A is cut off, B ahead", .advance, "/fast/cbr-600.mp3", seekFirst: 300, first: "/cut/cbr-60.mp3", for: 45).finish()
pair("28 A is cut off, B ahead", .pause, "/fast/cbr-600.mp3", seekFirst: 300, first: "/cut/cbr-61.mp3", for: 45).finish()
