# Native audio (ticket 02, 2026-11-28 and 29)

## On the owner's iPhone (2026-11-29, build 5.1, iOS 27.2.1, Bluetooth output)
From the native records the owner copied out. Ticket 02's comments have the times, and ADR 2 says what was not measured.
- **JavaScript stops when the phone locks.** While native audio played, the last thing it wrote, when the page was hidden, came 0.1 to 0.4 s after the app went to the background, in the three times looked at. It ran again only as the app came back. With no audio playing, it once ran for about 13 s in the background, so don't rely on either.
- **The order when the owner locks the phone**, all six times: locked, inactive (6 to 25 ms later), **active** (47 to 92 ms), inactive, background (60 to 125 ms). So the lock isn't late, and one `active` doesn't mean that the app came back. Use the background and foreground records. The spike's report assumed otherwise, and got "First sound" wrong.
- **Face ID** can unlock the phone during or just after locking it. Once, the phone was unlocked 0.7 s after it locked, and locked again 1.6 s later. `unlocked` often comes twice in a row.
- **iOS 27's `didBecomeActiveNotification` does arrive**, a few ms after `setActive(true)`. It came for four of the six calls. The other two were a resume from the lock screen and a second tap on the button, when the session was probably still active. The simulator never sent it. There were no interruptions, so nothing is known yet about the inactive and resumption notifications. Ticket 08 has to find that out on the phone.
- **Swiping the app away** recorded `terminate` after one of the two swipes between checks, and not after the other. So a missing `terminate` doesn't mean a crash, and one doesn't show who ended the app (ticket 06).
- `AVQueuePlayer` moved on to the next remote item while locked, with no silence. The next item became ready about 10 s before the first ended.
- An item told to play 1.2 s before the lock, and still loading then, started 2.4 s after the lock. That is with the background time `QueuePlayer` asks for while it waits to play. It was one valid try, on an item that took 3.7 s to load.
- Stored MP3s play at 3x (measured 2.99x) and 0.5x (0.52x), locked or not. Remote MP3s at addresses that redirect three or four times over `https` play too.
- The records file can be written while the phone is locked, with the protection described below.
- `MPNowPlayingInfoCenter` shows the title, position and length, and play and pause work. Artwork is not sent yet (ticket 07).
- **A stream and its stored copy can have different lengths** (1699 s and 1671 s), probably because the host puts different adverts in each copy (ticket 13).
- **"Couldn't load the latest episodes"** (ticket 05): of the test screen's loads that were seen, two failed, a later one worked, and one after the app was swiped away and reopened failed again. The normal app showed its library in between. The screen calls `observeLatestEpisodes` directly, once, as it opens. The normal app goes through `withLocalCopy` (`src/localCopy.ts`), which shows the saved copy and hides the error, so a library on screen doesn't show that the backend was reached. That call fails if the query **or any of its three subscriptions** does, and drops the reason. Find the reason first. Not checked: whether the normal app's calls fail too. The screen doesn't check for a session before it asks, as the normal app does. That may or may not matter.

Everything below was written before the phone checks. **Where it differs from the above, the above is right.** "Compiled" means on the `xcode-27` runner (Xcode 27.1, iOS 27.1 SDK). Simulator results say so. **A simulator does not suspend apps or lock like a phone, so it says nothing about what happens while locked.**

## Adding a Swift file to project.pbxproj
- The command in [capacitor-and-swift.md](capacitor-and-swift.md) **compiles as it writes it** (proven, first build). Its file references include `explicitFileType = undefined`, which is harmless but junk. Ticket 02 rewrote them in the short form the other files use: `{isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = X.swift; sourceTree = "<group>"; }`. It also put `0920` back.
- A local plugin registers as the notes say: subclass `CAPBridgeViewController`, register in `capacitorDidLoad`, and make that subclass in `SceneDelegate.swift`.
- Capacitor calls plugin methods on its own queue named "bridge", not the main one. Move to the main one before using AVFoundation or UIKit.

## iOS 27 changed things that most examples still use
Seen as deprecation warnings in the compile log, then read in Apple's documentation.
- **Interruptions**: `AVAudioSession.interruptionNotification`'s types are deprecated. Use `didBecomeActiveNotification`, `didBecomeInactiveNotification` (`deactivationContextKey` → `DeactivationContext`: `source`, `interruptionContext?.reason`) and `resumptionRecommendationNotification` (`resumptionContextKey` → `ResumptionContext.recommendation == .shouldResume`). They are posted on the main queue. **Ticket 08 should be built on these.** https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions
- The global `.AVPlayerItemDidPlayToEndTime` names are deprecated: use `AVPlayerItem.didPlayToEndTimeNotification` and so on.
- `AVPlayerItem.errorLog()` is deprecated: use `fetchErrorLog(completionHandler:)`.
- Apple's documentation pages need JavaScript, but the data behind them is plain JSON: `https://developer.apple.com/tutorials/data/documentation/<path in lower case>.json`.

## Speed
- Apple promises only 1x to 2x for every item. Above 2x depends on `canPlayFastForward`, and below 1x on `canPlaySlowForward`. Each "ready" record holds both.
- `audioTimePitchAlgorithm = .timeDomain` is for voice, from 1/32x to 32x.
- `player.defaultRate` (iOS 16+) is the speed `play()` uses.

## Knowing that the phone is locked
- `isProtectedDataAvailable` and its two notifications. They report a lock only on a phone with a passcode. On the owner's iPhone they came first, not late. Without one, all that can be told is that the app is in the background.
- A file written while locked must not be `.complete`. Ticket 02 sets `.completeUntilFirstUserAuthentication` on its files.

## The web build
- `@capacitor/core` has side effects and isn't marked otherwise. **Importing it normally, even in a branch the build removes, changes the web bundle** (measured). `import()` inside a branch on `import.meta.env.MODE === 'iphone'` leaves all 10 files byte for byte the same, with and without `amplify_outputs.json` (measured). The check must be written out in that branch: **with the imported constant `IS_IPHONE_APP` (`src/client.ts`), the chunk goes into the web build** (measured). Ticket 05 needs this for the native bridge.

## Choices in the plugin to keep in mind
- Native code never calls JavaScript, so the spike's measure of whether JavaScript runs is not affected. Ticket 05 will want events. Whether sending one wakes JavaScript was not established, so don't rely on it.
- While the player is waiting to play, it asks iOS for background time, so a play followed by a lock has time to load.
- The records file (`audio-records.jsonl`) has no size limit, and records each launch and move to the background even when the test screen isn't used. Ticket 06 must limit it.
- `http://` audio will be refused by App Transport Security (not tried on a phone). Ticket 05 should decide what to do with such feeds.

## Reported by others, not verified (read only as search summaries: Apple's forum blocks automated reading)
- On iOS 27 beta and 27.0.1, opening Notification Center is said to pause an `AVQueuePlayer` playing **video** with sound. Audio alone is not mentioned. https://developer.apple.com/forums/thread/838683 If a check pauses unexpectedly, look for this first.
- iOS 27 has a new NowPlaying framework. In the simulator, its details are said to appear only after a second lock, without the playback buttons. https://developer.apple.com/forums/thread/848425 Ticket 02 uses the older `MPNowPlayingInfoCenter`, which compiled without a deprecation warning. Ticket 07 should choose between them. **Apple says not to use both**: mixing them for local playback is undefined. https://developer.apple.com/documentation/nowplaying

## Measured in an iOS 27.0 simulator (two runs; not a phone)
- `AVQueuePlayer` moved on to the second remote item by itself, with no silence between them. At the "ended" notification, `currentItem` was still the item that had ended. The change of item was recorded right after it. The second item became ready about 9 s before the first ended.
- Speed, from the position: 2.99x at 3x and 0.51x at 0.5x, on a stored AAC file. `canPlayFastForward` and `canPlaySlowForward` were true for it, both remote and stored.
- After `setActive(true)` succeeded, **none of iOS 27's three session notifications arrived**. Neither did the older interruption notification or a change of output. The owner's iPhone does send the first of them (see the top).
- A player can be "waiting" with the reason `AVPlayerWaitingWithNoItemToPlayReason` while it has an item that is still loading. Don't take that reason to mean the queue is empty.
- Ended with `simctl terminate`, the app kept its native records and web storage. The last timestamp in `localStorage` was within about a second of the last native record, so web storage is not lost over more than a few seconds.
- An `audio/mp4` file is stored with the ending `.mp4`, and plays.
- `location.replace('/?audio-test')` works in the shell: it loads the same page again, with the query.
- How it was done, if it is needed again: a pull-request workflow with no secrets, as in commit 7788c48 (`.github/temporary-simulator/`, removed afterwards). It had a local server that answers byte ranges, plain http allowed in that build's Info.plist only, and a script added to the synced page to press the buttons. `simctl get_app_container ... data` finds the records, and `simctl pbpaste` reads what was copied. Starting the simulator takes most of the 11 to 13 minutes. Xcode 27's image has no app called "Simulator" for `osascript` to use, so the simulator could not be locked.

## Reading the records without being misled (ticket 02's review fixes, 2026-11-28; from code and documentation)
- **Compare times, not the state in a record.** `QueuePlayer` takes `at` when it is told of a change, but writes the record later on the main queue. `app` and `locked` are from then, so a start just before the lock can be written as "background". Ticket 06 will need the same care.
- **The order when locking is at the top: it is not the one Apple's pages suggest.** Control Center and alerts also make the app inactive, but then active again. Apple only says that the lock is reported "shortly before" protected files close, and gives no time: https://developer.apple.com/documentation/uikit/uiapplication/protecteddatawillbecomeunavailablenotification
- `willEnterForeground` is about all the app's scenes together, not one, and also comes around launch when the app opens in the foreground: https://developer.apple.com/documentation/uikit/uiapplication/willenterforegroundnotification
- **Nothing tells a swipe by the owner from iOS ending the app.** Apple says `applicationWillTerminate` is generally not called when the user quits an app that supports background execution. It may be called when iOS ends one running in the background: https://developer.apple.com/documentation/uikit/uiapplicationdelegate/applicationwillterminate(_:) So ticket 06's "closed by the owner, ended by iOS, or crashed" may not be possible. Its "as far as iOS tells" allows for that.
- **Capacitor reloads the page when iOS ends its web process** (`webViewWebContentProcessDidTerminate` in `WebViewDelegationHandler.swift`: `bridge?.reset()`, then `webView.reload()`). The app and native audio should carry on, with no native launch record. Only a line that JavaScript writes as its page loads shows it. Ticket 05's bridge must be ready for a new page joining a player that is already playing.
- A short time away proves nothing about starting while locked. Don't let a later run of the app stand in for the one being tested either.
- `iphone.yml` cancels a build in progress when the same pull request is pushed again. Wait for it if its time matters.
- `seek`'s `finished` can be false, and the call still answers. Without tolerances, a seek can also land somewhere else. Check `finished` and the position.
- Error text (`String(describing: error)`) can hold episode addresses. Remove them before they reach the playback log (ticket 06).

## iPhone and TestFlight settings for a locked test (Apple's pages, read 2026-11-28)
How to run one is in [phone-checks.md](phone-checks.md), which leaves Face ID on.
- Face ID can unlock the phone at a glance. Settings → Face ID & Passcode → "Use Face ID For" has the options. https://support.apple.com/guide/iphone/set-up-face-id-iph6d162927a/ios **The name of the switch for unlocking was not checked on a current page.** A search summary of Apple's iOS 12 guide calls it "iPhone Unlock". Support pages often answered 429, so several could not be read, including the one about unlocking with an Apple Watch.
- Require Passcode can't be changed from "immediately" while Face ID, Touch ID or Apple Pay is used, so check it when Face ID unlocking is off: https://support.apple.com/en-us/119586
- Do Not Disturb and silent mode don't silence alarms: https://support.apple.com/en-us/118444 No page read says what they do to timers.
- TestFlight: the app's page → App Information → Automatic Updates. The page shows the latest available build, and others are under Previous Builds: https://testflight.apple.com/ So it doesn't prove which build is installed. The `launch` record's `build` does.
- Stolen Device Protection can add a Face ID check and an hour's wait to some security changes away from home or work, or everywhere if set to Always: https://support.apple.com/en-us/120340
