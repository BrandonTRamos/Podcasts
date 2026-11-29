# 05: Play an episode with native audio

**What to build:** On the iPhone app, tapping an episode streams it through native audio, and every control in the app works on it. It keeps playing with the phone locked. This is the first real slice: it brings in the native bridge, the iPhone's player, and the Swift audio plugin grown from the spike. The queue, the lock screen, interruptions and recording while locked come in later tickets. (Spec: Seams, Player, Native audio; stories 20, 21, 25 to 32.)

**Blocked by:** 02, 03

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** `docs/iphone/README.md`, and all of `native-audio.md` and `capacitor-and-swift.md` there; ADR 2; and the `Player` interface in `src/services.ts`, whose comments say what `connect` and `setUpcoming` must do. For the human step, `docs/iphone/phone-checks.md`. In particular:

- **Stored copies wait for ticket 13.** Until then, downloads on the iPhone app are the web's, whose `blob:` addresses native code can't play. So the iPhone's player streams every episode, and one downloaded in the iPhone app doesn't play offline. Say so in the README until ticket 13.
- **The queue while JavaScript runs**: `setUpcoming`, `skipToNext` and moving on at the end of an episode work as the `Player` interface says, through JavaScript. At an end, the episode is also marked played, as on the web. If an episode ends while JavaScript is stopped, playback stops there, and JavaScript marks it played and moves on when it next runs. Tickets 10 and 11 make that work while locked.
- **Swift tests**: there is no test target, shared scheme or test step yet. Add them to the project and to `iphone.yml`, with no secrets, and record how in `docs/iphone/capacitor-and-swift.md` for the later tickets.
- **Evidence on the phone**: once the test screen is gone, there are no native records to copy until ticket 06. For this ticket, go by what the owner sees and hears, and the position shown on return.
- **Start from the spike**: keep `AudioPlugin.swift`, `QueuePlayer.swift`, `AudioRecords.swift` and `TinCanViewController.swift` in `ios/App/App/`. How to remove the test screen, `AudioSpikePlugin.swift` included, is at the top of `src/audioSpike/index.tsx`. `src/audioSpike/native.ts` goes too, and it holds the TypeScript for the audio plugin. Take what the bridge needs from it first. In `scripts/iphone/clientBuilds.test.ts`, keep the check that the web build has no Capacitor code. Delete what the test screen left on the phone, once: its `audio-spike` folder, and `audioSpike.stored` in `UserDefaults` (`AudioSpikePlugin.swift`). Two Swift comments are older than the phone checks and need correcting: when the lock is reported (`AudioRecords.swift`), and which audio session notifications a phone sends (`observeSession` in `QueuePlayer.swift`).
- **The web build must not change**, except for a shared fix for the Latest list if its cause is there. Import `@capacitor/core` only as `native-audio.md` says, then compare `dist/` with the build from `main`, and explain any difference.
- **iOS can end the web process on its own**: Capacitor then loads the page again while native audio plays on. The new page has to join the player that is already playing.
- **Signing out and back in**: the iPhone's player is also connected at each sign-in, and stopped when disconnected. `src/SigningBackIn.test.tsx` shows what the web's does.
- **`http://` audio**: iOS is expected to refuse it, which has not been tried. Decide what to do with such feeds, and record why.
- **The Latest list**: what is known so far is in `native-audio.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] The iPhone app's services hand the app a player built on native code; the web app's are unchanged
- [x] All native code is reached through one native bridge, and the shared fakes have a fake of it
- [x] Tapping an episode streams it through native audio, from its saved position
- [x] Play, pause, seek, skip back and skip forward by the intervals from Settings, and any speed from 0.5x to 3x, act at once
- [x] The screens show what the web app's show: episode, position, length, playing, loading until sound comes out, and the existing message when the file cannot be played
- [x] Speed and skip intervals are remembered between launches
- [x] The position is saved on pause, when another episode replaces this one, and at intervals while the app is open. A save is also started when the app goes to the background, but may not finish until it comes back: JavaScript can stop within about a second (ADR 2). Ticket 09 makes that place safe
- [x] A position saved on another device is taken up when this episode is loaded and paused, as on the web
- [x] A stream that drops picks up again when the network returns, keeping the place
- [x] Playback continues with the app in the background and the phone locked, and on return the screens show the true position at once
- [x] The spike's test screen is gone
- [x] Tests drive the whole app over the fake native bridge: controls reach native code, what native code reports shows on screen, saves reach the backend
- [x] Swift logic that can be separated from Apple's audio classes has unit tests that run on the macOS runner
- [x] The Latest list loads from the backend on the iPhone app, not only from its saved copy. In the spike, "Couldn’t load the latest episodes" came and went, and the cause was never found. It is found and fixed, or what was tried is recorded
- [x] On the phone: an episode plays for about two minutes locked, and each control in the app works. Longer listening is tried in normal use (ticket 02). Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. The compile, its checks and 19 Swift tests pass on GitHub's runners. **Nothing here has been tried on a phone.** How it works is in the README ("Native code"), and what later tickets need is in `docs/iphone/capacitor-and-swift.md` ("Swift unit tests", "Adding to the native bridge") and `docs/iphone/native-audio.md`.

**Not ticked**, as they depend on what Apple's player really does: streaming from the saved position, the controls acting at once, what the screens show, a dropped stream, playing while locked, and the phone check. They are built, and their JavaScript is tested over the fake. So are the parts of the Swift that the unit tests cover (`Place`, `Recovery` and `Failure`). `QueuePlayer.swift` is only compiled.

**Decided, and why**

- **Commands have IDs, and each native state names the last one taken up.** JavaScript passes over a state from before its latest command, so a late report can't undo a control, or save the wrong place. If native code refuses a command, JavaScript asks for its state and shows that.
- **A new page joins native audio.** Native code keeps the whole episode, the position last saved and any end not yet dealt with. So a new page knows what is left to save, and doesn't deal with an end twice. **One gap**: if iOS ended the page and the episode then ended, the new page marks it played but doesn't start the next one, as it hasn't loaded the queue yet. Tickets 10 and 11 replace this.
- **What happened while JavaScript was stopped is saved with the time it is found**, and not the time it happened. So it can wrongly win over a change made on another device in between, until ticket 09.
- **Nothing is saved on signing out.** The app has already cleared what the device keeps, so a save then would be kept for the next sign-in.
- **Recovery is in Swift**, as JavaScript is stopped while the phone is locked. Its waits, and what iOS may prevent, are in `native-audio.md`.
- **`http://` audio is asked for over `https://`**, and App Transport Security stays as it was. Why, and what isn't covered, is in `native-audio.md`.
- **A pause that nobody here asked for is a pause.** Otherwise a call would leave the episode loading for ever. Ticket 08 does the rest.
- **The Swift tests run on macOS** and not in a simulator. They took about a minute in all, where starting a simulator took most of 11 to 13 minutes (ticket 02).
- **The lock screen is still the spike's**: title, position, play and pause (ticket 07).
- **`skipToNext` has no button in the app**, on either client. On the web only the OS media controls use it. The test calls the player for it.
- **What the test screen kept in web storage goes too**, as it held addresses.

**The web build**: all 10 files are byte for byte those built from `72ed995`, with and without a configuration. Two things could have changed it. The first try left two extra bytes, a pair of braces, because the iPhone's branch was inside another `if`. It is now a branch of its own. The code that records why the Latest list failed is left out of the web build altogether.

**The Latest list: the cause was not found**, so nothing was fixed. What was tried, what it showed and the main suspect are in `native-audio.md`. The next build's playback log says which call failed and why, and when the backend itself sent the list. That item is ticked because it allows for recording what was tried. **It does not mean that the list is known to load.**

**Found in review before this was pushed, or before the last push.** Each has a test, unless it says otherwise:

- If native code refused to load an episode, the place of the one still playing would have been saved as the new one's.
- A failed episode's place could be saved again after a move.
- A file replaced during a move to its start would have left the position stuck.
- A failing file that says that it is at the start would have lost the listener's place.
- Not covered by a test, as these are in `QueuePlayer.swift`: playing again from the end would have ended at once; one line could have stopped the app by reading what it was changing; a quick pause and play could have been taken for a pause by iOS; a file that failed within a second of iOS pausing it would have played on, even if the listener had paused it too; and losing the network could have been taken for a bad file, and given up on after about 15 s.

**Not verified, and only a phone can show it**: everything not ticked above; starting part way through an episode and then locking at once (`play()` comes later than in the spike's check); what iOS reports when a call or lost headphones stop playback; any recovery from a real loss of network; a page that iOS loads again, which can't be made to happen; and whether web storage, which holds the speed and the intervals, lasts for weeks. On the owner's iPhone it survived TinCan being swiped away and opened again (ticket 02).

**For the owner to try** (a build of this branch, with Automatic Updates off; about two minutes locked is the most):

1. Open Latest, and play an episode. It shows as loading, then plays.
2. Pause, play, seek, skip both ways, then try 0.5x, 1.25x and 3x. Each acts at once, and the position is right.
3. Play, lock the phone for about two minutes, then come back. It kept playing, and the position is right at once.
4. Pause part way, play another episode, then go back to the first. It starts from its place. Then pause it, play it again and lock the phone at once: it should still start.
5. Close TinCan and open it again. The speed is the same, and the episode is ready where it was.
6. While one plays, turn airplane mode on for about a minute, then off. Once what had loaded runs out, it should stop and then carry on by itself from the same place. A lot may have loaded already, in which case it may not stop at all.
7. Copy the playback log from Settings. Its `latest …` lines say whether the list came from the backend, and if not, why, in names and codes (`native-audio.md` says how to read them). If it has `window disconnected` while an episode played, say what played on after it. It may hold more than is needed, so keep it out of the repo.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Only step 6 needs the phone offline.

### 2026-11-29: after the review of the integration branch

No phone has run any of this. `QueuePlayer.swift` and `AudioPlugin.swift` are still only compiled.

- **There is one native player for as long as the app runs.** It belonged to the window, so it would have ended with it if iOS took the window's memory back while audio played. It would have stopped without a word, and the native queue would have gone too. The next window's page now joins the player, as a page loaded again does. A command from an older window is refused. `AudioCommands.swift` decides that, with unit tests. The rest is only compiled. iOS can't be made to do this, so no step tries it. Step 7 now looks for it in the log.
- **Each command about the loaded episode names it**, and native code does nothing to any other. `pause` doesn't: it pauses whatever is loaded, as the listener wants silence. The rest are `play`, `seek`, `adopt`, `next`, and `stop` when it is for one episode. JavaScript then shows what is really loaded. `load` of the episode already loaded leaves it where it is. See ticket 10, whose queue made this matter.
- **A stored copy's failure is never the network's.** Offline, a copy that broke part way was tried for ever, with no message. It now gives up after three tries, as it does online. The decision has unit tests. A damaged copy can't be made on the phone.
- **The Latest list's lines had errors' own text in them**, with what looked like an address or a token taken out. Amplify's own client was run over made-up answers, and a made-up identity ID in one of them got through. Now there are only fixed names and codes. Each suspect was run again, and they can be told apart, but for one pair that never could: no network for the credentials, and none to renew the session. `native-audio.md` has both. The query's errors now keep the ones behind them, which were lost before. The criterion stays ticked for the same reason: what was tried is recorded. **The cause still isn't known.**
- **The shared data service no longer checks which client it is.** It takes an optional listener, which only `iphoneServices.ts` gives. So the code for these lines is no longer left out of the web build altogether. There, the listener is missing, and an error still just reports the failure, as before.
- **Left until after the phone checks**: splitting `QueuePlayer.swift`, and other changes that would move a lot of Swift that no phone has run. They are in `native-audio.md` ("Follow-ups from the review").

**The web build**, compared with `b5dc69e` with and without a made-up configuration: 3 of its 10 files differ, the same ones as for ticket 09. Without minifying it, and leaving out the order of its code, the script differs only in:

- the unused listener for the Latest list's failures, and the errors kept as a `cause`, which nothing there reads
- `whenQueueKnown`, which the web never calls, and which shares a function with `whenSaved`
- `forgetChanges`, which is now `forgetPodcast` and `forgetAll`. Both do nothing there
- a name for the text of one line in the log, which is the same

Some code has also moved, as the speeds and skips are now in `playerSettings.ts`. So the web app does the same as before.

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**What was tried**

- From Latest, an episode showed as loading and then played, with sound (the owner). In the log, it played 2.0 s after play was asked for. It started at 0:00.
- **It played for 201 s with no stall: about 198 s in the background, 113 s of that with the phone locked.** Its place moved by 231.0 s, which is right for the 1.15x it was set to. The owner said that the place was right on return.
- In the app, the log has pause and play twice, skip forward by 30 s and by 45 s, and skip back by 10 s.
- Latest loaded from the backend all five times that the log has. **The cause of its failures still isn't known.**
- The owner also said that the slider, and 0.5x, 1.25x and 3x, worked. **The log doesn't back that up.** It has no move by the slider. It doesn't record speeds as they are chosen, but the speed was 1.15x from the first pause on. They may have been tried before that.

**Accepted without being tried:** starting from a saved place, also when locked at once; a stream that drops; the message for a file that can't be played; the speed and the episode kept after closing the app.
