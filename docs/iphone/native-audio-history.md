# Native audio: history and evidence (ticket 02, 2026-11-28 and 29)

**Evidence only: don't take a rule from here.** What holds now is in [native-audio.md](native-audio.md). Where the two differ, that one is right. Most of this is about ticket 02's trial version. For one, the player no longer moves on to the next item by itself: see [native-queue.md](native-queue.md). "Here" and "the top" mean this document.

These once were sections here, and each now has a file of its own:

- [latest-and-refresh.md](latest-and-refresh.md): why the Latest list and pulling to refresh failed (the identity pool), and how to read the log's lines.
- [lock-screen.md](lock-screen.md): the lock screen, its picture and the next button.
- [embedded-chapters.md](embedded-chapters.md): what Apple reads from an MP3 and an MP4.
- [voice-boost-and-smart-speed.md](voice-boost-and-smart-speed.md): the two engines, the streaming PCM pipeline, the `smart speed` log lines and the retired `AVPlayer` findings.

## On the owner's iPhone (2026-11-29, build 5.1, iOS 27.2.1, Bluetooth output)
From the native records the owner copied out. Ticket 02's comments have the times, and ADR 2 says what was not measured.
- **JavaScript stops when the phone locks.** While native audio played, the last thing it wrote, when the page was hidden, came 0.1 to 0.4 s after the app went to the background, in the three times looked at. It ran again only as the app came back. With no audio playing, it once ran for about 13 s in the background, so don't rely on either.
- **The order when the owner locks the phone**, all six times: locked, inactive (6 to 25 ms later), **active** (47 to 92 ms), inactive, background (60 to 125 ms). So the lock isn't late, and one `active` doesn't mean that the app came back. Use the background and foreground records. The spike's report assumed otherwise, and got "First sound" wrong.
- **Face ID** can unlock the phone during or just after locking it. Once, the phone was unlocked 0.7 s after it locked, and locked again 1.6 s later. `unlocked` often comes twice in a row.
- **iOS 27's `didBecomeActiveNotification` does arrive**, a few ms after `setActive(true)`. It came for four of the six calls. The other two were a resume from the lock screen and a second tap on the button, when the session was probably still active. The simulator never sent it. There were no interruptions, so nothing is known yet about the inactive and resumption notifications. What ticket 08 does until a phone shows it is in [interruptions.md](interruptions.md).
- **Swiping the app away** recorded `terminate` after one of the two swipes between checks, and not after the other. So a missing `terminate` doesn't mean a crash, and one doesn't show who ended the app. What the log now says of how a run ended is in [playback-log.md](playback-log.md).
- `AVQueuePlayer` moved on to the next remote item while locked, with no silence. The next item became ready about 10 s before the first ended.
- An item told to play 1.2 s before the lock, and still loading then, started 2.4 s after the lock. That is with the background time `QueuePlayer` asks for while it waits to play. It was one valid try, on an item that took 3.7 s to load.
- Stored MP3s play at 3x (measured 2.99x) and 0.5x (0.52x), locked or not. Remote MP3s at addresses that redirect three or four times over `https` play too.
- The records file can be written while the phone is locked, with the protection described below.
- `MPNowPlayingInfoCenter` shows the title, position and length, and play and pause work. This was the spike. Ticket 07 added the rest, and little of it has been tried on a phone: see [lock-screen.md](lock-screen.md).
- **A stream and its stored copy can have different lengths** (1699 s and 1671 s), probably because the host puts different adverts in each copy. What the player does about it is in [downloads.md](downloads.md).
- **"Couldn't load the latest episodes"** (**the cause is in [latest-and-refresh.md](latest-and-refresh.md)**): of the test screen's loads that were seen, two failed, a later one worked, and one after the app was swiped away and reopened failed again. The normal app showed its library in between. The screen calls `observeLatestEpisodes` directly, once, as it opens. The normal app goes through `withLocalCopy` (`src/localCopy.ts`), which shows the saved copy and hides the error, so a library on screen doesn't show that the backend was reached. That call fails if the query **or any of its three subscriptions** does, and drops the reason. Find the reason first. Not checked: whether the normal app's calls fail too. The screen doesn't check for a session before it asks, as the normal app does. That may or may not matter.

Everything below was written before the phone checks. **Where it differs from the above, the above is right.** "Compiled" means on the `xcode-27` runner (Xcode 27.1, iOS 27.1 SDK). Simulator results say so. **A simulator does not suspend apps or lock like a phone, so it says nothing about what happens while locked.**

## Adding a Swift file to project.pbxproj
- The command in [capacitor-and-swift.md](capacitor-and-swift.md) **compiles as it writes it** (proven, first build). Its file references include `explicitFileType = undefined`, which is harmless but junk. Ticket 02 rewrote them in the short form the other files use: `{isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = X.swift; sourceTree = "<group>"; }`. It also put `0920` back.
- A local plugin registers as the notes say: subclass `CAPBridgeViewController`, register in `capacitorDidLoad`, and make that subclass in `SceneDelegate.swift`.

## Reported by others, not verified (read only as search summaries: Apple's forum blocks automated reading)
- On iOS 27 beta and 27.0.1, opening Notification Center is said to pause an `AVQueuePlayer` playing **video** with sound. Audio alone is not mentioned. https://developer.apple.com/forums/thread/838683 If a check pauses unexpectedly, look for this first.
- iOS 27 has a new NowPlaying framework. In the simulator, its details are said to appear only after a second lock, without the playback buttons. https://developer.apple.com/forums/thread/848425 Ticket 02 uses the older `MPNowPlayingInfoCenter`, which compiled without a deprecation warning. Ticket 07 kept it: see [lock-screen.md](lock-screen.md).

## Measured in an iOS 27.0 simulator (two runs; not a phone)
- `AVQueuePlayer` moved on to the second remote item by itself, with no silence between them. At the "ended" notification, `currentItem` was still the item that had ended. The change of item was recorded right after it. The second item became ready about 9 s before the first ended.
- Speed, from the position: 2.99x at 3x and 0.51x at 0.5x, on a stored AAC file. `canPlayFastForward` and `canPlaySlowForward` were true for it, both remote and stored.
- After `setActive(true)` succeeded, **none of iOS 27's three session notifications arrived**. Neither did the older interruption notification or a change of output. The owner's iPhone does send the first of them (see the top).
- Ended with `simctl terminate`, the app kept its native records and web storage. The last timestamp in `localStorage` was within about a second of the last native record, so web storage is not lost over more than a few seconds.
- An `audio/mp4` file is stored with the ending `.mp4`, and plays.
- `location.replace('/?audio-test')` works in the shell: it loads the same page again, with the query.
- How it was done, if it is needed again: a pull-request workflow with no secrets, as in commit 7788c48 (`.github/temporary-simulator/`, removed afterwards). It had a local server that answers byte ranges, plain http allowed in that build's Info.plist only, and a script added to the synced page to press the buttons. `simctl get_app_container ... data` finds the records, and `simctl pbpaste` reads what was copied. Starting the simulator takes most of the 11 to 13 minutes. Xcode 27's image has no app called "Simulator" for `osascript` to use, so the simulator could not be locked.

## Reading the records without being misled (ticket 02's review fixes, 2026-11-28; from code and documentation)
- **Compare times, not the state in a record.** `QueuePlayer` takes `at` when it is told of a change, but writes the record later on the main queue. `app` and `locked` were from then, so a start just before the lock could be written as "background". The playback log's lines have neither, for that reason.
- **The order when locking is at the top: it is not the one Apple's pages suggest.** Control Center and alerts also make the app inactive, but then active again. Apple only says that the lock is reported "shortly before" protected files close, and gives no time: https://developer.apple.com/documentation/uikit/uiapplication/protecteddatawillbecomeunavailablenotification
- `willEnterForeground` is about all the app's scenes together, not one, and also comes around launch when the app opens in the foreground: https://developer.apple.com/documentation/uikit/uiapplication/willenterforegroundnotification
- **`applicationWillTerminate` doesn't tell a swipe by the owner from iOS ending the app.** Apple says that it is generally not called when the user quits an app that supports background execution. It may be called when iOS ends one running in the background: https://developer.apple.com/documentation/uikit/uiapplicationdelegate/applicationwillterminate(_:) `didDiscardSceneSessions` may tell them apart, sometimes, but no phone has shown that yet: see [playback-log.md](playback-log.md).
- A short time away proves nothing about starting while locked. Don't let a later run of the app stand in for the one being tested either.
- `iphone.yml` cancels a build in progress when the same pull request is pushed again. Wait for it if its time matters.
- Error text (`String(describing: error)`) can hold episode addresses, so it never goes in the playback log: see [playback-log.md](playback-log.md).

## iPhone and TestFlight settings for a locked test (Apple's pages, read 2026-11-28)
How to run one is in [phone-checks.md](phone-checks.md), which leaves Face ID on.
- Face ID can unlock the phone at a glance. Settings → Face ID & Passcode → "Use Face ID For" has the options. https://support.apple.com/guide/iphone/set-up-face-id-iph6d162927a/ios **The name of the switch for unlocking was not checked on a current page.** A search summary of Apple's iOS 12 guide calls it "iPhone Unlock". Support pages often answered 429, so several could not be read, including the one about unlocking with an Apple Watch.
- Require Passcode can't be changed from "immediately" while Face ID, Touch ID or Apple Pay is used, so check it when Face ID unlocking is off: https://support.apple.com/en-us/119586
- Do Not Disturb and silent mode don't silence alarms: https://support.apple.com/en-us/118444 No page read says what they do to timers.
- TestFlight: the app's page → App Information → Automatic Updates. The page shows the latest available build, and others are under Previous Builds: https://testflight.apple.com/ So it doesn't prove which build is installed. The `launch` record's `build` does.
- Stolen Device Protection can add a Face ID check and an hour's wait to some security changes away from home or work, or everywhere if set to Always: https://support.apple.com/en-us/120340

## Follow-ups from the review (2026-11-29)
**These were left until after the phone checks, as each would move a lot of Swift that no phone had run.** The owner ended those early, and most of that Swift still hasn't been tried on a phone (tickets 05 to 15, last comments). Nothing here changes what the app does. Do them one at a time.
- **Split `QueuePlayer.swift`**, which is about 1,400 lines. It joins up what the tested types decide, and isn't tested itself. The file fetched ahead has since moved to `RecordingFile.swift`, with choosing a file and recovering from one that fails. Interruptions have moved to `PlaybackInterruptions.swift`, and storing the place to `StoredPlace.swift`. Other parts with clear limits: the background time, and reading chapters.
- **Download names**: in `Downloader` and `DownloadStore`, `name` is sometimes what a download's files are called, and sometimes which try it is (a `DownloadTask`). `copy(of:)` is the audio in one type and a record's copy in another. `episode` is an ID there, and in `LogFile.Line`. **`Download.Wanted` and `LogFile.Line` are stored as JSON, so a renamed field has to keep its stored name** (`CodingKeys`), or what is on the phone can't be read.
- **Protecting and replacing a file** is written out in `Downloader`, `PlaybackLog`, `LogFile` and `StoredChanges`. One small tested file could have it, with each caller deciding what to do about a failure. `StoredChanges` doesn't protect a file again as soon as it is renamed, but does before its next write. Don't change any file's format.
- **An episode's ID with its podcast's** goes as two arguments through `StoredChanges` and its callers. A small `EpisodeRef` could hold both. Keep the stored fields flat.

## Speed, and files written while locked
- Apple promises only 1x to 2x for every item. Above 2x depends on `canPlayFastForward`, and below 1x on `canPlaySlowForward`. Each "ready" record holds both.
- A file written while locked must not be `.complete`. Ticket 02 sets `.completeUntilFirstUserAuthentication` on its files.

## The web build
- Until ticket 12 of "the iPhone app only", the web app and the iPhone app were built from the same code with a build-time switch, and the iPhone app's native code had to stay out of the web app's build. There is now one build, the iPhone app's, so none of that applies. Ticket 12 found that the iPhone build had carried the web's player, downloads and file storage worker all along, unused, as the switch only removed the iPhone half from the web build.

## The records file
- The records file, `audio-records.jsonl`, is gone since ticket 06. The playback log's native lines take its place: see [playback-log.md](playback-log.md).
