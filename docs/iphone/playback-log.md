# The playback log on the iPhone (ticket 06, 2026-11-29)

**Build 8.1 ran this on a phone, but not everything was tried** (ticket 06's last comment). "Read" means read on Apple's pages that day by ticket 06. "Research" means it was found in research before the ticket, and not checked again.

## Writing a line
**`PlaybackLog.shared.record(…)`, described at the top of `ios/App/App/PlaybackLog.swift`.** It works from any thread. `QueuePlayer` and `AudioSession` have a `record` of their own that calls it. `QueuePlayer`'s adds `t=`, the position.
- **Don't make it take a `String`.** Words are `StaticString`s and values are `LogValue`s (`LogLine.swift`), so a line can't hold an address. For an error, use `.failure(Failure(error))`. `.name` is only for names that Apple chooses. TinCan's own cases have a `word`, which is a `StaticString`, and a run's ID is a `.run`. If a branch's line doesn't compile, give it one of those values: never `String(describing:)`, `localizedDescription`, `userInfo`, a path or a header.
- **The episode** is the one that was loaded at the line's time, even if another has been loaded since. So give `at` the time that it happened, which `Observers` passes on. Name any other episode: `about: .episode(id)` (ticket 13's downloads, or an item of ticket 10's queue). Use TinCan's ID, and never the feed's, which can be an address.
- **300 lines is little.** Write none that repeats every few seconds. `PlaybackEvents` gives failures and tries a line for the first five of each, until it plays again. Moving the seek slider writes one for each move made.
- A domain that isn't in `Failure`'s list is written as `other`, as any text can be one. Add Apple's there if they turn up.
- JavaScript's own lines mustn't hold an error's message either. `refusal` in `src/native/calls.ts` gives only a code. `latestLog.ts` gives only names and codes from its own lists (`latest-and-refresh.md`). `withoutPrivate` is only for lines from before: it misses an address with no `https://`, for one.

## Reading it

- JavaScript writes `native setAutomaticAdSkipping rejected` when the bridge refuses a preference update. The app sends the current choice again after an eligibility refresh. Check `enabled` on the next `ad playback` line to see which setting the player used.
- `ad playback` reports each prepared sample-buffer load, seek or output rebuild. `from` identifies a stream or stored copy. `at` is the source position and `intervals` counts manifest entries before joining adjacent ads. `enabled` records the automatic skipping setting, `exact` indicates a trusted position and `reader` says whether the player can prepare cuts. `manual` marks an interval excluded for a deliberate seek.
- `ad retained` records the source bounds and one reason for releasing held audio. `queued` gives the seconds of playback left in the renderer at the selected speed when the player released the audio, or `unknown` if the clock was unavailable. `deadline` means the wait expired. `low-buffer` means there was too little known playback time left. Other reasons are `read-error`, `fallback`, `short-tail`, `discontinuity` and `size`. The last means a rollback storage limit was reached or a temporary write failed. A retained interval may have been prepared while paused, so the line alone cannot establish whether the Listener heard it.
- `publisher selected` means the Listener chose Play Original in the episode menu or restarted on the enclosure after a prepared stream failed. Edited recordings have no player-side skips. On older recordings, `ad skipped start=… end=…` marks an automatic skip in source seconds. `undo skip` records the same bounds on the replayed episode. `moved on after=replay` marks the return to the interrupted successor. None includes a grant, address or token.
- **Books** use fixed failure reasons in the playback log. `book playback failed why=network` can precede a native retry. `authorization` calls for reconnecting. `range`, `unsupported` and `decoding` are terminal for that load. Keep the listener, book title, server address, track path and credentials out of every line.
- `native` lines come from Swift, with the time that it happened. Their order among themselves is always right. **Where they meet JavaScript's lines is by time**, so it is a guess if the clock was changed.
- `t=` is where the episode was as the line was written, usually a few milliseconds after the line's time. It is left out if the episode has been replaced since.
- **`app to background` and `app to foreground` alone say that the app left or came back.** Around a launch, `app to foreground` can come too. `phone locked` isn't leaving, and "active" isn't in the log.
- `asked to play` and `asked to pause` are what was asked, and `playing` and `paused` what followed. `playing` is what Apple's player says, and doesn't prove that there was sound. `paused by=unknown` means that the player paused, and nothing had yet said why. That can be a call or lost headphones, a file about to fail, or perhaps the end of the episode, as the player pauses itself there and may say so before it says `ended`. Look at the lines around it. The other causes, and the lines about interruptions and outputs, are in [interruptions.md](interruptions.md).
- `stalled` is one line for each stall. `recovered` is written only once it plays again. After a seek, waiting isn't a stall until it has played on.
- `lines dropped to save space` means that the native file reached its limit before JavaScript took the lines.
- `page loaded` is JavaScript's, and isn't a new run: iOS can end the web process alone. Only `native launch` is a new run.
- The screens' line says `screens restored as they were left` here, and `screens restored` in the retired web app. It can't tell who closed the last run.

## How the last run ended
Only what iOS said is written. **Anything else is "cause unknown"**: iOS or the listener may have ended it, or it crashed, or the phone went off. Don't turn that into a cause. `RunHistory.swift` decides, and has unit tests.

| Evidence | What the log says | Its limits |
| --- | --- | --- |
| [`didDiscardSceneSessions`](https://developer.apple.com/documentation/uikit/uiapplicationdelegate/application(_:diddiscardscenesessions:)) during the run, which then wrote nothing more after 5 s | "closed from the app switcher, iOS said" | Read: it means that the user closed it there, but is also called for scenes that UIKit "can no longer display". It isn't called when iOS takes back memory |
| The same at the next launch | "an earlier run was closed from the app switcher, perhaps after it had ended" | Read: that is when it is called if the app wasn't running. So the owner may have swiped away an app that had already ended, and the cause stays unknown. The scene's identifier says which run |
| `willTerminate` | "told by iOS that it was ending, but not why" | It came for one of the owner's two swipes ([native-audio-history.md](native-audio-history.md#on-the-owners-iphone-2026-11-29-build-51-ios-2721-bluetooth-output)), so it says nothing of the cause |
| [`UIScene.didDisconnect`](https://developer.apple.com/documentation/uikit/uiscene/diddisconnectnotification) | `window disconnected` | Read: either the user closed it, or iOS wanted its memory |
| Another build number | "TinCan's build has changed since the last run" | Installing it may have ended the run, or come after |
| MetricKit | A line of its own, perhaps long after: "iOS reports that the app crashed", or that it "ended the app for using too much memory" | Below |

**Not known until the phone shows it**: whether `didDiscardSceneSessions` comes at all in an app with one window, and whether it comes at once or at the next launch.

**MetricKit** (`CrashReports.swift`)
- Read: `MetricManager` is new in iOS 27. Apple says to have **one**, as two reading the same reports each get only some. Each report has a build, a time range and, sometimes, a process ID. It can be a crash, with a category that can be missing, or the app going over **its own** memory limit.
- Read: there isn't a report for every event. Nothing reports one swipe, or iOS ending one app to give others memory. Research: those are only counted, in a daily report with no way to tell which run, so it isn't used.
- A report names a run only if its process, build and time fit exactly one, as iOS reuses process numbers (inferred). Otherwise it says `run=unknown`. **What time range a crash report gives isn't known.** If it isn't the crash's own, reports may never match. Then use the line's `from` and `to`, and look at that before changing the rule.
- Not known: whether a TestFlight build gets any. Developers have said that they got none, or got them late (https://developer.apple.com/forums/thread/765149 and https://developer.apple.com/forums/thread/806457, seen only as search summaries). **No report doesn't mean no crash.**
- Only codes are written. `exceptionReason`, `terminationReason`, `virtualMemoryRegionInfo` and call stacks can hold any text.
- A `download interrupted` line with `cancelled=0` should mean that the app was closed from the app switcher (research; no phone has shown it). It can come long after that. Downloads have lines of their own: see [downloads.md](downloads.md).

## How the lines reach JavaScript
- **Native code keeps a line until JavaScript says that it has stored it** (`LogFile.swift`, `src/iphoneLog.ts`). If the page ends before it says so, it gets the line again, and passes over it by its number. It stores the last number it has in the same value as the lines, so neither can be saved without the other.
- **Numbers are never used again.** So native code gives out only lines that are in its file. If it loses its numbering, it gives the new one another name.
- The event is only a hint. Capacitor drops events when nothing is listening (research, in its source), and none is sent in the background. So JavaScript also reads the lines as its page loads and as it shows again.
- The file is limited to 256 KB. Past that, about the newest half is kept. It is replaced as a whole, by renaming a new file over it. Its protection and backup exclusion are set again each time, as Apple says that file operations can [reset them](https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup) (read).
- **A file that can't be read isn't an empty one.** Before the phone is first unlocked, lines wait in memory, up to 200, and neither file is replaced.
- What the next launch needs is in `playback-runs.json`, so dropping lines loses none of it. While an episode plays, it is written every 10 s, so the `seen` time and the position can be that old.
- **`audio-records.jsonl`, from the builds before ticket 06, could hold episodes' addresses.** It is never read. Builds up to 8.1 deleted it at launch, and the owner's phone has had 8.1, so nothing deletes it now. What JavaScript had in its log before this build is kept, with any addresses taken out (`withoutPrivate`).

## For later tickets
From research, and not checked again unless it says so.
- **The queue's lines** are in [native-queue.md](native-queue.md). An item's notification can come on any thread (read), so take the episode from the item. `AVQueuePlayer` drops a failed item without a word if it moves on by itself (measured on macOS). A player whose own `status` is `failed` can't be used again. That has a line, `player failed`, but nothing makes a new one yet, unless iOS resets its media services.
- **Apple's pages disagree about stalls** in ordinary files. The [stall notification's](https://developer.apple.com/documentation/avfoundation/avplayeritem/playbackstallednotification) says that they don't play on (read). [`automaticallyWaitsToMinimizeStalling`](https://developer.apple.com/documentation/avfoundation/avplayer/automaticallywaitstominimizestalling)'s says that playback resumes by itself. Go by what the phone does.
- **Privacy manifest**: Apple wants a [declared reason](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api) for some APIs, such as `UserDefaults`, file timestamps, free space and the time since the phone started. This ticket adds none of them. The app has no `PrivacyInfo.xcprivacy`, and uses none of them now: the one use of `UserDefaults`, to clean up after ticket 02, went in the iPhone-only work (its ticket 01). A ticket that needs more of these should add the manifest.
