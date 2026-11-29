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
- `MPNowPlayingInfoCenter` shows the title, position and length, and play and pause work. This was the spike. Ticket 07 added the rest, which no phone has run yet: see "The lock screen".
- **A stream and its stored copy can have different lengths** (1699 s and 1671 s), probably because the host puts different adverts in each copy (ticket 13).
- **"Couldn't load the latest episodes"** (what ticket 05 found is in its own section below): of the test screen's loads that were seen, two failed, a later one worked, and one after the app was swiped away and reopened failed again. The normal app showed its library in between. The screen calls `observeLatestEpisodes` directly, once, as it opens. The normal app goes through `withLocalCopy` (`src/localCopy.ts`), which shows the saved copy and hides the error, so a library on screen doesn't show that the backend was reached. That call fails if the query **or any of its three subscriptions** does, and drops the reason. Find the reason first. Not checked: whether the normal app's calls fail too. The screen doesn't check for a session before it asks, as the normal app does. That may or may not matter.

## "Couldn't load the latest episodes" (ticket 05): not found yet
**The cause is not known.** The phone has not been tried since. What was tried, off the phone, on 2026-11-29:
- **The shell's origin is not refused.** Cross-origin preflights from `capacitor://localhost` got the same answers as ones from the web app, from all three services: the data API, `cognito-idp` and `cognito-identity`. The realtime socket was not tried from there.
- **Amplify's own client and our `observeLatestEpisodes` were run against a faked network**, in jsdom and not WebKit. Each case had a process of its own. (In one process, Amplify kept its socket from case to case, so cases after the first didn't test the socket at all.) Each was watched for 3 s, so Amplify's 15 s timeouts were not reached:

| What fails | What the list gets |
| --- | --- |
| The socket never opens, closes at once, or drops | No error. Amplify connects again by itself |
| One network failure, of the query, the credentials or the token refresh | No error. Amplify tries again |
| The socket's connection is refused (401) | The episodes, **then an error from each of the three subscriptions** |
| The identity pool's credentials are refused | **An error. The query is never sent** |
| The network stays down for the credentials, the query or an expired token's refresh | **An error** |

- **The identity pool is the main suspect, not the proven cause.** Nothing here uses its credentials, but Amplify fetches them before each request, even for user-pool requests. If that fails, it says that nobody is signed in. They are kept only in memory, so each page load fetches them again: the query and the three subscriptions asked for them four times at once. In the spike, the failures came as a page loaded.
- **In the spike, an error after the episodes arrived also showed the message**, as that screen showed any error. So the message didn't prove that the list hadn't loaded. `withLocalCopy` hides the same error.
- **No fix was made**, as there was nothing to show it would be the right one. Trying again by itself would also hide the reason. Without the identity pool, Amplify would not fetch these credentials, but that is a change to the backend.
- **The next build shows the reason**, in the playback log (Settings): `latest loaded from the backend: N episodes` when the backend itself answers, and `latest query failed, online: …` when it doesn't, with every error behind it. `query` is the list itself. `new`, `changed` and `deleted` are its subscriptions. Addresses, emails and tokens are taken out. Only the iPhone app has these lines (`latestLog.ts`).

Everything below was written before the phone checks. **Where it differs from the above, the above is right.** "Compiled" means on the `xcode-27` runner (Xcode 27.1, iOS 27.1 SDK). Simulator results say so. **A simulator does not suspend apps or lock like a phone, so it says nothing about what happens while locked.**

## The lock screen (ticket 07, 2026-11-29)
From Apple's pages and other apps' published code, read that day. **No phone has run it yet.** "The lock screen" here includes Control Center and the buttons on headphones and other accessories.

**`MPNowPlayingInfoCenter` and `MPRemoteCommandCenter`, not iOS 27's NowPlaying framework.** The older pair already worked on the owner's iPhone, does all that is needed, and isn't deprecated on Apple's pages. The new one offers nothing this app needs, is reported to go wrong in the simulator (below), and each mistake with it would cost a phone check. Look again if Apple deprecates the old one, or the phone shows a fault that only the new one fixes. Then replace all of it at once: **Apple says that mixing them for local playback is undefined**. https://developer.apple.com/documentation/nowplaying

**The next button beside the skip buttons (ticket 10): both may not be possible.**
- Apple doesn't say which buttons iOS draws, only that [the app doesn't control it](https://developer.apple.com/documentation/mediaplayer/mpnowplayinginfocenter).
- Reported, not checked on a device: iOS draws **one pair** beside play. With both kinds on, it draws the skips, and next can't be reached from the lock screen or Control Center. https://github.com/yuroyami/KitePlayer/issues/836
- Pocket Casts has handlers for both. Its comments say that the skip commands back the **on-screen** buttons, and that **hardware** next and previous buttons arrive as the track commands (`setInterval` and `nextTrackCommand` in its [PlaybackManager.swift](https://github.com/Automattic/pocket-casts-ios/blob/17aeca82381776d55712322ac7b686f7f70e28dc/podcasts/PlaybackManager.swift)).
- The web app in Safari differs: there, next takes skip forward's place (`mediaSession.ts`). Don't assume that native code does the same.
- **Not known**: what iOS 27.2.1 draws with all three on, or with skip back and next on and skip forward off.
- **So for ticket 10**: on its first phone build, turn on both skips and next with something queued, and note what the lock screen, Control Center and the headphones each do. If next isn't drawn, try skip back and next, with skip forward off. That takes skip forward off the lock screen while something is queued, so the owner must agree. If neither works, it is the owner's choice: skips on the screen and next from headphones only, or next in their place. A registered handler doesn't prove that there is a button. `LockScreen.swift` says where next goes.
- [Two presses on AirPods are next, and three are previous](https://support.apple.com/guide/airpods/devb2c431317/web). Apple doesn't say which command an app gets. Both are off until ticket 10, so those presses should do nothing. An app probably can't tell a headphone's next from the lock screen's (inferred).

**What to keep in mind**
- **Every command starts [on](https://developer.apple.com/documentation/mediaplayer/mpremotecommand/isenabled)**, even with no handler. So next, previous, press-and-hold seeking, stop and change of speed are turned off. The rest are on only while an episode is loaded.
- **The skips move by the listener's own intervals**, not the one in the event. Apple says to use [the event's](https://developer.apple.com/documentation/mediaplayer/mpremotecommandcenter/skipforwardcommand), which matters for a spoken "skip 2 minutes", but Siri is out of scope. An event from before a change could hold the old interval. The `remote control` record holds what iOS offered, so a phone check can show whether they ever differ.
- Pocket Casts shows no interval above 99, and Apple gives no limit. The app offers 5 to 90, so TinCan has no cap. What iOS draws for 5, or for a value it has no symbol for, isn't known.
- **A press is acted on before its handler returns**, when iOS calls it on the main thread. A paused, locked app may be suspended again after that. Apple doesn't say which thread it uses, so a call on another is passed to the main one without waiting, as waiting could stop both. `play` then asks for background time before it activates the session.
- **Play only plays, and pause only pauses.** iOS can send play twice (Pocket Casts works round that). Only the toggle changes direction, and it goes by what was asked for: pressed while the episode loads, it pauses.
- iOS moves the position on by itself, so it is told again only on a change, or when it is more than 1 s out (`NowPlaying.isOff`). A seek can land elsewhere than asked, and this corrects that once it plays on.
- **Artwork never delays the rest.** An address can come from any feed, so the file is limited to 10 MB and 25 million pixels, must be `https`, and is made into a picture of at most 1024 pixels a side. A late answer is dropped if the episode has changed (`Artwork`). A failed fetch is tried again at the next play, when the network returns, and when the app is opened. Once paused and suspended, an app can't fetch. While it plays, it can [use ordinary sessions](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background).
- **Ticket 10**: the next episode's artwork isn't fetched ahead. It is fetched once that episode is loaded, as audio plays.
- **Ticket 13**: save the artwork with the download, in the same folder. The cache here is the ordinary HTTP one, in `Caches`. What goes in it is up to the host and to iOS, iOS can clear it, and using a stale copy needs the network. So **there may be no artwork offline** until then.
- `MPMediaItemArtwork`'s handler is said to be called off the main thread, and to **end the app in Swift 6 mode if Swift takes the closure for a main-actor one** (forum reports, seen only as search summaries: https://developer.apple.com/forums/thread/764874). The project is in Swift 5 mode. It is made outside the main-actor class all the same, in a `@Sendable` closure that holds only the finished picture.
- What is shown can also reach [the Journal app and Siri's suggestions](https://developer.apple.com/documentation/mediaplayer/mpnowplayinginfocenter). The spec doesn't ask for that to be turned off, so it isn't. `MPNowPlayingInfoPropertyExcludeFromSuggestions` would. No address goes in any field.
- **A long pause**: iOS can end a paused, suspended app. Then no handler is left, and nothing here can prevent that. Don't play silence to avoid it. If playing on is slow after a long pause but does work, look first at `Recovery.stuckWaits`: a file that stops without failing is loaded again only after 20 s. Nothing makes the player again if it has failed itself, or after iOS resets its media services.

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
- `@capacitor/core` has side effects and isn't marked otherwise. **Importing it normally, even in a branch the build removes, changes the web bundle** (measured). `import()` inside a branch on `import.meta.env.MODE === 'iphone'` leaves all 10 files byte for byte the same, with and without `amplify_outputs.json` (measured). The check must be written out in that branch: **with the imported constant `IS_IPHONE_APP` (`src/client.ts`), the chunk goes into the web build** (measured). Ticket 05 uses this for the native bridge (`main.tsx`). **Only where the branch is put matters too**: written as an `if` inside another, it left a pair of braces in the web build (measured). So it is a branch of its own, `if (import.meta.env.MODE === 'iphone' && outputs)`. Outside an `import()`, an inline `IS_IPHONE_APP ? a : b` does leave the web build byte for byte the same (measured: `amplifyServices.ts`).

## Choices in the plugin to keep in mind
- Native code sends JavaScript its state as it changes, but never in the background. Whether sending one wakes JavaScript was not established, so don't rely on it.
- While the player is waiting to play, it asks iOS for background time, so a play followed by a lock has time to load.
- The records file (`audio-records.jsonl`) has no size limit. Since ticket 05 it grows in normal use, by a line every 10 s of playback. Ticket 06 must limit it.
- **An episode at an `http://` address is asked for over `https://`** (ticket 05, `forNative` in `iphonePlayer.ts`). App Transport Security stays on, and will refuse plain `http` (not tried on a phone). Browsers do the same for audio on an `https` page. The setting that would allow it, `NSAllowsArbitraryLoadsForMedia`, is one that Apple says to use only for media that is already encrypted and isn't personal. A private feed's address can hold the listener's key, which plain `http` would send in the open. https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowsarbitraryloadsformedia Not covered: a host with no `https`, and one whose `https` address redirects to plain `http`. Both show the message that the file can't be played. The log then has `NSURLErrorDomain -1022` if App Transport Security refused it. Look at this again if a show the owner follows needs it.
- **A file isn't asked to move until it is ready**, and an episode that starts part way doesn't play until that move is made. Asking earlier, with a completion handler, is thought to end the app. That is from the agent's memory: Apple's page doesn't say so, no source was found, and it wasn't tried. Waiting is safe either way. So part way in, `play()` is called later than in the spike's check, and perhaps after the lock. The session is already active by then. **Starting part way and locking at once is not tried on a phone.**
- **A pause that nobody here asked for is a pause**, whatever caused it, or the app would show an interrupted episode as loading for ever. Ticket 08 should say more. A failing file can also look like a pause just before its failure is reported, so a failure within 1 s of one counts as being while it played. This comes from reading, and neither was seen on a phone.
- **Recovery** (`Recovery.swift`): a file that had got going is loaded again after 1, 4 and 10 s. Then native code gives up, unless the network is at fault, as any failure is while the phone is offline: it then tries every 30 s. It tries at once when the network returns or the app comes back. A file that stops without failing is loaded again after 20 s, then 40 and 60, or 5 s after the network returns. **With no sound, iOS may suspend the app when its background time runs out**, so a long loss of network while locked may only be picked up when the app is next opened. None of this was tried on a phone.

## Reported by others, not verified (read only as search summaries: Apple's forum blocks automated reading)
- On iOS 27 beta and 27.0.1, opening Notification Center is said to pause an `AVQueuePlayer` playing **video** with sound. Audio alone is not mentioned. https://developer.apple.com/forums/thread/838683 If a check pauses unexpectedly, look for this first.
- iOS 27 has a new NowPlaying framework. In the simulator, its details are said to appear only after a second lock, without the playback buttons. https://developer.apple.com/forums/thread/848425 Ticket 02 uses the older `MPNowPlayingInfoCenter`, which compiled without a deprecation warning. Ticket 07 kept it: see "The lock screen".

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
- **Capacitor reloads the page when iOS ends its web process** (`webViewWebContentProcessDidTerminate` in `WebViewDelegationHandler.swift`: `bridge?.reset()`, then `webView.reload()`). The app and native audio should carry on, with no native launch record. Only a line that JavaScript writes as its page loads shows it. Since ticket 05, a new page joins the player that is already playing, and the log says `page loaded`, then `player joined native audio`. Not tried on a phone: iOS can't be made to end the web process.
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
