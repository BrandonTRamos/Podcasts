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
          first: String = "/fast/cbr-15.mp3", for seconds: Double = 24, rate: Float = 1) -> Run {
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
    wait(seconds)
    return run
}

pair("1 B loaded ahead", .pause, "/fast/cbr-600.mp3").finish()
pair("2 B loaded ahead", .advance, "/fast/cbr-600.mp3").finish()
pair("3 B moved before it is added", .advance, "/fast/cbr-600.mp3", seekFirst: 300).finish()
pair("4 B moved once ready", .advance, "/fast/cbr-600.mp3", seekReady: 300).finish()
pair("5 B moved before it is added, then slow to load", .advance, "/slow20/cbr-600.mp3", seekFirst: 300, for: 75).finish()
pair("6 VBR B moved before it is added", .advance, "/fast/vbr-600.mp3", seekFirst: 300).finish()
pair("7 B is missing", .advance, "/missing/cbr-600.mp3").finish()
pair("8 B is missing", .pause, "/missing/cbr-600.mp3").finish()
pair("9 B loaded ahead, at 3x", .advance, "/fast/cbr-600.mp3", seekReady: 300, first: "/fast/cbr-60.mp3", for: 28, rate: 3).finish()

do {
    let run = pair("10 B moved once ready, then moved on to by hand at the end", .pause, "/fast/cbr-600.mp3", seekReady: 300, for: 18)
    run.show("before")
    run.player.advanceToNextItem()
    run.show("after advanceToNextItem")
    wait(2)
    run.show("2 s later")
    run.player.play()
    wait(2)
    run.finish()
}
do {
    let run = pair("11 moved on by hand while playing, B ready", .pause, "/fast/cbr-600.mp3", seekReady: 300, for: 5)
    run.player.advanceToNextItem()
    run.show("after advanceToNextItem")
    wait(2)
    run.finish()
}
do {
    let run = pair("12 paused, moved on by hand, B ready", .advance, "/fast/cbr-600.mp3", seekReady: 300, for: 5)
    run.player.pause()
    run.player.advanceToNextItem()
    run.show("after advanceToNextItem")
    wait(2)
    run.show("2 s later")
    run.player.play()
    wait(1)
    run.finish()
}
do {
    let run = pair("13 the next one swapped", .advance, "/fast/cbr-600.mp3", seekReady: 300, for: 5)
    let old = run.player.items()[1]
    let c = item("/fast/cbr-500.mp3")
    run.watch(c, "C") { c in
        c.seek(to: time(200), toleranceBefore: .zero, toleranceAfter: .zero) { log("   C seek done \($0), at \(c.currentTime().seconds)") }
    }
    run.player.remove(old)
    run.show("after remove")
    log("can insert: \(run.player.canInsert(c, after: run.player.currentItem))")
    run.player.insert(c, after: run.player.currentItem)
    run.show("after insert")
    wait(16)
    run.finish()
}
do {
    let run = pair("14 pause, and advance only once B is ready", .pause, "/fast/cbr-600.mp3", seekReady: 300, for: 5)
    run.player.actionAtItemEnd = .advance
    wait(16)
    run.finish()
}
do {
    let run = Run("15 A alone", atEnd: .advance)
    let a = item("/fast/cbr-5.mp3")
    run.watch(a, "A")
    run.player.insert(a, after: nil)
    run.player.play()
    wait(8)
    run.finish()
}
do {
    let run = pair("16 B starts past its end", .advance, "/fast/cbr-20.mp3", seekReady: 40, for: 22)
    run.finish()
}
pair("17 A's file is shorter than its length says", .pause, "/fast/cbr-600.mp3", first: "/fast/vbr-20.mp3", for: 30).finish()
