# Interruptions and lost output (ticket 08, 2026-11-29)

**Only two things here have been seen on the owner's iPhone** (iOS 27.3, 2026-12-22, from the log): a timer, and Bluetooth going away. Nobody has seen what it sends for a call or Siri. `Interruptions.swift` has unit tests. `QueuePlayerTests.swift` drives the player's book controls and interruption handling with stand-ins for the phone's audio session and lock screen. "Read" means read on Apple's pages that day by ticket 08. "Research" means it was found before the ticket and not checked again.

## How it works
- `AudioSession` writes a line for each thing that iOS says, then passes it on in plain terms. **`Interruptions` decides**, with no Apple audio classes. `PlaybackInterruptions` does it: it has the session and `Interruptions`, and tells `QueuePlayer` to pause (`halt`) or to play on (`start`).
- **Pausing is always allowed. Carrying on by itself isn't**, unless iOS says to, it was playing when this interruption began, and nothing has been said against it since. The listener's pause and a lost output both count against it. If anything is unclear, it stays paused. The listener can press play at any time, with no "end" from iOS.
- **Every pause that the listener or iOS makes goes through `QueuePlayer.halt`**, which leaves the episode not wanted, calls off `Recovery`'s next try and stores the place (ticket 09). What native code does to the player by itself doesn't, such as changing its file: the top of `QueuePlayer.swift` lists these. `start` makes an episode wanted, and is called for the listener's play, for iOS's word to carry on (`PlaybackInterruptions.carryOn`), and after an end if nothing known had stopped it (`isToPlayOn`). The one other way is a file that fails just as the player pauses for no known reason. `startIfAble` is the only place that starts the player, and never starts an episode that isn't wanted. It also checks where the sound would go, unless the listener has just asked.
- If the player starts without `startIfAble`, it is paused, with a line: `player started by itself, so paused`. Apple says that `AVPlayer` pauses for an interruption, and speaks of it resuming (read), which doesn't say whether it can resume by itself.
- Playback carries on without a seek, so nothing rewinds. If the file failed meanwhile, it is loaded again at the place kept.
- The session is never made inactive, as the lock screen's controls could go with it (inferred). It is made active again before each play.

## Choosing an output in Now Playing

Tap the output icon beside the current device name at the top right. The [system picker](https://developer.apple.com/documentation/avkit/avroutepickerview) offers the destinations iOS makes available, including [connected Bluetooth accessories](https://support.apple.com/guide/iphone/iph01b6ea9a3/ios). Pair accessories in Settings. TinCan never reconnects or pins a device.

[AudioOutput.tsx](../../src/AudioOutput.tsx) reserves the space and removes it when a dialog covers the player. [AudioOutputPlugin.swift](../../ios/App/App/AudioOutputPlugin.swift) puts the real picker there, reads the current route on changes and keeps device names out of JavaScript and the log. Opening the picker leaves playback alone. Switching between two available external outputs can keep playing. If iOS reports a lost output or playback moves from an accessory to the phone speaker, the existing pause rule still applies.

The WebKit checks verify placement and the Swift interruption tests cover the pause decision. Hearing a switch in both directions and checking which accessories iOS offers require a real phone with both devices connected.

## What Apple says (read)
[Handling audio interruptions](https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions) has most of this.
- **Inactive**: `source` is `.app` (us) or `.system`. The guide says that `interruptionContext` describes any interruption by the system. [Its own page](https://developer.apple.com/documentation/avfaudio/avaudiosession/deactivationcontext/interruptioncontext) says that it is there only when another app interrupted. So it can be missing, and `source` decides.
- **The recommendation** comes after a system interruption, or in "some cases when activation was rejected". It doesn't wait for the other app to say that it has finished. Apple doesn't say that one always comes.
- **Active** has no details. It is never a reason to play.
- The reason for an interruption can't tell a call from an alarm, Siri or directions.
- The new three come on the main queue, the older one and media services' on the main thread, and a change of output on another thread. Those on the main thread are handled at once (`Observers`, `atOnce`). Otherwise, one that iOS sent before a press on the lock screen could be handled after it, and undo it.
- **Lost output**: `AVPlayer` pauses when headphones are disconnected. Since iOS 17, iOS also interrupts the Now Playing app when its output disconnects, [by default](https://developer.apple.com/documentation/avfaudio/avaudiosession/setprefersinterruptiononroutedisconnect(_:)). Leave that on. These and the change of output can come in any order, and any one is enough.
- [`.override`](https://developer.apple.com/documentation/avfaudio/avaudiosession/routechangereason/override) means that the **app** changed the output, which TinCan never does. So it doesn't show that the listener chose it. (The research had it as perhaps the listener's choice.)
- **After a media services reset**, the player has to be made again and the session set up again, and [nothing may play until the listener asks](https://developer.apple.com/documentation/avfaudio/avaudiosession/mediaserviceswereresetnotification). The session's observers stay. A file can fail because of the reset before iOS reports it (`Failure.isRestart`), so `Recovery` doesn't try that one again. A player that fails for any other reason still isn't made again.
- **Directions**: [`.spokenAudio`](https://developer.apple.com/documentation/avfaudio/avaudiosession/mode-swift.struct/spokenaudio) pauses for another app's short spoken prompt. Never set `interruptSpokenAudioAndMixWithOthers` here: that is for the maps app, and it mixes. Carrying on depends on what iOS says afterwards.
- **"Never mixed" has a limit**: [`.playback`](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/playback) stops other apps that don't mix. An app that asks to be mixed may still be heard.
- `setPrefersNoInterruptionsFromSystemAlerts` stays off. On, TinCan would play on under a ringing call's banner.

## What the iPhone did (measured, iOS 27.3, 2026-12-22)
- **A timer from the Clock app** (build 77.1, locked, Bluetooth): the older notification came first, then `session inactive` with reason 0, 6 ms later. The output moved to the speaker while it rang, and back 16 ms before the end. The older one's end came with its option to resume, and the recommendation `says=resume` 5 ms after it. It carried on at the same place.
- **Bluetooth going away** (build 73.1, five times while playing): `output lost` came first and paused it. The interruption followed 0.8 to 0.9 s later, with reason 4. It stayed paused each time until the listener pressed play.

## Guesses, for the phone check to settle
Those in the code are marked **provisional** there. When the phone shows one, record it here and change its test.

| Guess | Why, and what would change it |
| --- | --- |
| The older notification is used too. After its end, 1 s is left for the recommendation (`olderWait`). | Either may be all that comes. If the new ones always come, drop the older one. If the recommendation comes later than 1 s, wait longer. |
| **The recommendation decides**, even if the older one's end disagrees | Apple says that it replaces the older one. But a recommendation to resume after the older one has ended with no word, and the 1 s has passed, does nothing: look for `not carrying on why=iOS-did-not-say`, then `says=resume`. |
| A pause with no known cause was the interruption's if that begins within 2 s (`pauseBeforeStart`) | Look for the gap between `paused by=unknown` and `interrupted`. |
| A second beginning joins the one already open, unless iOS has ended that one and it stayed paused | Nothing tells a repeat from a second interruption. An end for the first can come during the second. Activation should then fail, and isn't tried again until iOS says more. |
| If iOS refuses the listener the audio, the next word from iOS to resume plays it, whether it was playing before or not | Apple mentions a recommendation after a refusal. They asked for it. |
| **Any move to the phone's speaker while it plays is a lost output**, whatever the reason given | The reason for choosing the speaker in Control Center isn't known. If it can be told apart, that choice shouldn't pause. If starting on Bluetooth gives a brief move to the speaker, this would pause by mistake: look for `output lost` just after `asked to play`. |
| After an interruption, it stays paused if it was playing elsewhere and would now be on the speaker | If Bluetooth comes back a moment after a call, this stops it carrying on when it should. Look for `carrying on`, then `output lost`. |

## Known limits
- **The sound can move before the app hears of it.** `AVPlayer` and iOS's own interruption are what prevent even a moment on the speaker. Listen for it.
- **A late "inactive" could undo a press.** iOS makes the session of a suspended app inactive, and says so only when the app runs again (read, for the older notification). That may be just after play is pressed on the lock screen. The reason for it, number 1, is ignored, but it has been deprecated since iOS 16. Whether iOS 27's "inactive" does the same, and with what reason, isn't known. If play after a long pause starts and stops at once (ticket 07's check), look for `session inactive` after `asked to play`.
- **A file can fail before iOS says why the player paused.** A failure within 1 s of a pause with no known cause still counts as a dropped stream, and is tried again a second or more later. Anything iOS says before then calls the try off, and anything later pauses it again. So it could play for a moment if iOS says nothing for over a second. Without this, real drops wouldn't recover.
- **If iOS suspends the app during the 1 s wait**, the wait ends when the app next runs, perhaps hours later. If it took over 10 s, nothing starts (`why=too-late`).
- **iOS may suspend the app during a long interruption**, and need not wake it to recommend resuming. A late recommendation is followed, however long after. `after=` in `carrying on` says how long. Set a limit only if the phone shows that it starts at a surprising time.
- Reported by one developer, for iOS 27.0: after Siri, the end and the recommendation came only when Siri's card was dismissed (research: https://developer.apple.com/forums/thread/849429).

## As one episode ends and the next starts (ticket 10)
- **The player never starts the next one by itself** (`.pause` at the end). `startIfAble` starts it, so the output is checked then, even if it changed between the two. `listenerPlayed` isn't called, and the session isn't made active again: that could take the audio back from whatever has just interrupted.
- **If it was stopped for a known reason, the next one is loaded and left paused.** `ended` calls `interruptions.forget()` only with nothing to follow. So an open interruption may still carry on, with the next one. A lost output can't.
- **The player's own pause at the end isn't a reason.** It can be heard of before the end, and looks like a pause with no known cause. So a pause with no known cause within 1 s of the end (`Place.End.isToPlayOn`) lets the next one play. The same goes for an episode that was moved as it ended: it plays on from there, and `startIfAble` still checks the output. `halt` forgets that pause once a cause is known. **If iOS gives the cause only after the end, the next one starts and is then paused.** Between those, it could be heard for a moment. A lost output that `isOnPhone` shows by then doesn't start at all.
- Pressing next, in the app or on the lock screen, is the listener's play.
- **The gap noted by ticket 08 is closed**: JavaScript no longer starts the next episode as the app is opened.

## Reading the log after a check
Each is written with its time, and the session's own lines also have `output` and `volume`. Copy the log after each try. If a line isn't there, say "not seen", and not that iOS never sends it.

| Line | Means |
| --- | --- |
| `session active` | The new notification. It decides nothing |
| `session inactive by=iOS\|app\|unknown why=N` | The new notification. `why` is iOS's reason, as a number, if it gave one |
| `iOS on resuming says=resume\|stay-paused\|unknown` | The recommendation |
| `interruption type=1` or `type=0`, `options=N`, `why=N` | The older notification: 1 is the beginning, and 0 the end. Options of 1 is to resume |
| `rate changed why=…` | Why the player says that its rate changed. It can come first |
| `interrupted number=N new=… carry-on=…` | What was made of a beginning. `new=false` joined one already open. `carry-on` is `if-iOS-says`, or why not |
| `carrying on number=N after=S` | Told to resume, S seconds after it began. `session activated` or `session not activated` follows, and `playing` only once it plays |
| `not carrying on number=N why=…` | iOS said that it is over, and it stays paused. If `why` is `no-interruption`, none was open, and `number` is the last one |
| `output changed why=N before=…` | `before` and `output` are kinds of output, and never a device's own name. 2 is that the old one has gone |
| `output lost` | Only the listener can play it now. It can be written more than once for one loss |
| `paused by=…` | `listener`, `interruption`, `output-lost`, `media-services`, `refused`, or `unknown` if no cause was known yet. **Look at the next lines for the cause** |
| `session set up again category=…` | Something had changed what the audio is for. These are what it was |
