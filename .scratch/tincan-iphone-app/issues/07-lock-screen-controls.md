# 07: Lock-screen controls

**What to build:** On the iPhone app, the lock screen and Control Centre show what is playing and control it, and headphone and Bluetooth buttons work. Native code handles all of it, so it works while JavaScript is paused. The next button comes with the queue, in ticket 10. (Spec: Native audio; stories 38 to 40, 42, 43.)

**Blocked by:** 05

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** `docs/iphone/native-audio.md`, for iOS 27's new NowPlaying framework. The spike uses `MPNowPlayingInfoCenter`, which works on the owner's iPhone. Apple says not to use both, so choose one, and record why. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] The lock screen and Control Centre show artwork, episode title, podcast title, position and length
- [x] Play, pause, skip back and skip forward work from the lock screen
- [x] The skip buttons move by the intervals chosen in Settings, and follow a change to them
- [x] The scrubber seeks
- [x] Headphone and Bluetooth buttons play and pause
- [x] All of these work with the phone locked for long enough that JavaScript is paused
- [x] What was done from the lock screen shows in the app on return
- [x] An episode paused for ten minutes or more in normal use plays on at once from the lock screen. The phone doesn't have to be left alone for that time
- [x] Tests drive the whole app over the fake native bridge: what is playing and the skip intervals reach native code, and a control used on the lock screen shows on screen
- [x] On the phone: each control works from the lock screen and from headphones. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. On GitHub's runners (Xcode 27.1), the app compiles with no Swift warnings and all 38 Swift tests pass. `dist/` is byte for byte the one built from `72ed995`, without a configuration. **No phone has run any of this.** How it works is in the README ("Native code"). What was found out, and what later tickets need, is in `docs/iphone/native-audio.md` ("The lock screen").

**Not ticked**: everything but the app's tests, as only a phone can show the rest. It is all built. `LockScreen.swift` and `QueuePlayer.swift` are only compiled. `NowPlaying.swift` (what is shown, and how far a skip or the scrubber can move) has unit tests. So do the parts of `Artwork.swift` that choose the picture and limit it, but not fetching it over the network. "What was done from the lock screen shows in the app on return" is tested over the fake, but it needs the phone to show that iOS's controls reach native code.

**Decided, and why**

- **`MPNowPlayingInfoCenter`, not iOS 27's NowPlaying framework.** It already worked on the owner's iPhone, isn't deprecated and does all that is needed. Mistakes with the new one would each cost a phone check.
- **Skips move by the listener's own intervals**, whatever interval iOS sends, as on the web. The cost is that a spoken "skip 2 minutes" would move by the usual interval. Siri is out of scope.
- **The intervals are chosen in now playing**, by holding a skip button. Settings has no control for them. They are sent to native code as the app starts, and whenever one changes. `setSkip` is the only new call on the bridge.
- **Next, previous and press-and-hold seeking are off**, as commands start on. `LockScreen.swift` marks where ticket 10's next button goes. **iOS may not show next beside the skip buttons**, so ticket 10 may need the owner to choose. The evidence, and what to try, is in `native-audio.md`.
- **Presses are acted on before iOS is answered**, if it calls on the main thread, as it may suspend a paused app after that. `play` asks for background time first.
- **Artwork at an `http://` address is asked for over `https://`**, as audio is. Its size is limited, and it never delays the text. A late picture is never shown for another episode.
- **At an episode's end, skip forward does nothing.** Otherwise it would lose the end before JavaScript had dealt with it.

**Known gap, for tickets 09 and 11**: if an episode ends while JavaScript is stopped, then skipping back, scrubbing or playing it again from the lock screen loses that end. It is then not marked played. Playing it again already did this in ticket 05. The end has to be stored when it happens.

**Not verified, and only a phone can show it**

- everything not ticked, and which thread iOS calls the controls on
- what iOS draws for each skip interval, and which interval it sends after a change
- which command each headphone button sends. It is in the native records (`remote control`), but nothing in the app shows those until ticket 06
- that artwork appears, also for an episode started just before locking, and that making it doesn't end the app
- what happens on a skip past the end, or if the scrubber is moved to the end, while playing. The episode should end as usual
- whether an episode paused for long plays on at once. If iOS has ended the app by then, nothing in it can answer play. A player that has failed itself isn't made again. Since ticket 08, one that iOS stopped by resetting its media services is

**For the owner to try** (a build of this branch, with Automatic Updates off; about two minutes locked in all):

1. In now playing, hold each skip button and choose a new interval. Play an episode with artwork, then lock the phone. The lock screen shows its artwork, both titles, position, length and the new intervals.
2. After about 30 s locked, so that JavaScript has stopped, use pause, play, both skips and the scrubber. Each acts at once, and the skips move by the new intervals. Press one skip three times quickly: it moves three times as far.
3. Still locked, pause and play from the headphones, by each button that does that.
4. Pause from the lock screen and open the app. It is paused, at the same place.
5. Open Control Center. It shows the same things, and its controls work. Change a skip interval in the app, and the buttons there follow.
6. In normal use, with the phone free to use: pause for ten minutes or more, then press play on the lock screen. It plays on at once.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`).

### 2026-11-29: after the review of the integration branch

- The lock screen's controls now last as long as the app does, as the player does (ticket 05's note). So a new window can't add a second set of them, with one press acting twice. This is only compiled.
- How far a skip or the scrubber can move is now decided by `Place.within`, and its unit test moved with it. Nothing else changed.

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**What was tried**

- Skip back was changed to 10 s and skip forward to 45 s. The app's skips moved by that, and iOS offered 45 s for skip forward.
- From the lock screen or Control Center (the log can't tell them apart), skip forward moved by 45 s twice, 1.4 s apart. Pause and play each worked at once. The app was in the background, but **all four came after `phone unlocked`**, the first 2.4 s after it. That was probably Face ID. So no control was shown to work with the phone locked.
- The owner said that everything on the lock screen was as expected. They had been asked to check the artwork, titles, position, length and buttons. The log can't show those.
- The owner also said that skip back, the slider and three quick skips worked there. **The log has no such presses.** The last pause was made in the app, so a pause on the lock screen wasn't shown to carry over to the app.

**Accepted without being tried:** headphone and Bluetooth buttons; a pause of ten minutes or more; whether the buttons follow a change made while they show.
