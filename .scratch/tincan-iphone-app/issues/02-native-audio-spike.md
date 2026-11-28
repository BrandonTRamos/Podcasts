# 02: Native audio spike

**What to build:** A first, minimal cut of TinCan's own Swift audio plugin, behind a bare test screen that only the iPhone app shows. It exists to answer four questions on the owner's phone before any real work depends on the answers. The test screen is thrown away; the plugin is the seed of the real one if the spike passes. This ticket is a gate: see "Order of work" in the spec.

**Blocked by:** 01

**Status:** ready-for-human

**Where the code is:** branch `ticket/02-native-audio-spike`, draft pull request #76. It is not on `main` until the owner has run the checks on the iPhone and given the verdict. What is left is the owner's, so don't build it again.

**Human steps:** the owner installs the build, runs each check on the iPhone and reports what happened. Stop and say exactly what to do for each check.

The questions:

1. Does native audio play, and advance to the next item by itself, through an hour with the phone locked?
2. Does a file stored on the phone play at 3x and at 0.5x?
3. Does JavaScript in the shell keep running while the phone is locked and native audio plays, and if so for how long?
4. Is writing Swift with no local compiler, through cloud builds, tolerable?

- [x] The plugin is Swift in this repo, compiled by the pipeline from ticket 01; no community or paid audio plugin
- [x] The test screen can queue a remote episode followed by a second item, and a file stored on the phone, and set the speed
- [ ] With the phone locked for an hour, playback continues and the second item starts by itself (question 1)
- [ ] Play pressed and the phone locked at once: the item starts, or it does not, and which is recorded
- [ ] The stored file plays at 3x and at 0.5x (question 2)
- [ ] JavaScript writes a timestamp every few seconds to somewhere that survives; after the locked hour the test screen shows the gaps, which answer question 3
- [ ] The lock screen shows a title, and play and pause work from it
- [ ] The number of cloud builds this ticket took, and the time from push to running on the phone, are recorded (question 4)
- [ ] Results and the owner's verdict on question 4 are recorded under `## Comments`
- [ ] Pass: ADR 2 is written with what was measured, and tickets 05 to 17 are revised wherever a measurement contradicts them (they were written before it). Fail: that is said plainly, the tickets not yet done from 05 on are set to `wontfix` with the reason (the web-only prefactors 03, 04 and 12 stand either way), and the React Native fallback goes back to the owner for discussion

## Comments

### 2026-11-28: the code, and the owner's checks

The plugin and the test screen are built, but **nothing has run on a phone**: the owner's Apple membership is pending. This branch doesn't change the status: `ready-for-human` is what the integration branch set, as what is left is the owner's. Only criteria shown to be met are ticked: the first by the cloud builds, and the second by the tests and in a simulator, with a test file and not a real episode. The rest wait for the owner's checks below, and so do the pass or fail decision, ADR 2 and any change to tickets 05 to 17. **The pull request must not be merged before the owner's checks and verdict.**

**What was built**

- **Plugin** (`ios/App/App/`): `QueuePlayer.swift` around `AVQueuePlayer`, and `AudioPlugin.swift` for JavaScript to call it. There is no third-party audio code. It takes remote and stored items, plays from 0.5x to 3x and advances by itself. The lock screen gets a title, and play and pause. The audio session is spoken-audio playback, not mixed with other audio. Background audio is on. While an item loads, it asks iOS for background time, so a play followed by a lock has time to start. Starting again after an interruption is left to ticket 08.
- **Native evidence** (`AudioRecords.swift`): a file on the phone that only Swift writes. Each record is saved to storage as it happens. It holds each launch; the app going to the background and coming back; the phone locking (iOS reports this only with a passcode); each play, pause, speed change, end, advance, stall and failure; audio session and output changes; and, every 10 seconds while playing, the item, position, speed, buffer, output and volume.
- **JavaScript's evidence** (`src/audioSpike/timestamps.ts`): a timestamp every 5 seconds in web storage, apart from the native file. Writing one calls no native code. Native code never sends JavaScript events, and the screen asks native code nothing while hidden. So neither can keep the other going.
- **Results**: what played, the advance, silences, speeds, missing records and relaunches come from the native records alone. Speed is worked out from how far the position moved, not from what the player says. The gaps in JavaScript's timestamps are shown for each time in the background. The screen copies a summary, or everything, through native code.
- **Test screen**: only the iPhone build has it, behind an **Audio test** button. It opens on a fresh page, without the web player, so no web audio runs beside it. How to remove it is at the top of `src/audioSpike/index.tsx`. The plugin stays.
- **iOS 27**: it replaces the notifications of interruptions that most examples use. The plugin records the new ones. Ticket 08 needs them too. The details are in the research notes outside the repo.

**Cloud builds so far (question 4)**

"Push to compiled" runs from `git push` to the end of `xcodebuild`, and includes the Linux job before it. Each push to the pull request makes one unsigned build. No build has failed. None has been installed on a phone.

| # | Commit | What | `xcodebuild` | Push to compiled | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | de6ca9b | First Swift | 32 s | 110 s | Compiled, with 7 warnings: 6 about APIs deprecated in iOS 27, 1 about concurrency |
| 2 | 6214e90 | iOS 27's APIs, and the test screen | 45 s | 115 s | Compiled, no warnings |
| 3 | 6214e90 | The same, for a simulator | 56 s | 127 s | Compiled, then run |
| 4 | 7788c48 | More session records, and the merged branch | 53 s | 131 s | Compiled, no warnings |
| 5 | 7788c48 | The same, for a simulator | 60 s | 130 s | Compiled, then run |

Pushing this comment makes build 6. A commit can't hold its own build's time, so it is in the pull request's description. Count any later push too, and each signed build the owner starts (step 2). Each simulator run took 11 to 13 minutes in all, mostly starting the simulator. Push to running on the phone is not measured.

**Shown so far**

- **Compiled** in the cloud, as above. The check of the built app now also checks background audio. Capacitor's helper for adding Swift files to the project file works (build 1), but leaves junk in it, which was tidied.
- **In an iOS 27.0 simulator** (twice): an unsigned Release build, with a made-up tone, served from the runner itself. For those builds only, plain `http` was allowed and a script pressed the app's own buttons. Both runs used a temporary workflow with no secrets or environment. It has been removed.
  - The **Audio test** button opens the screen, and JavaScript reaches both plugins.
  - A remote item started at the chosen place. The second started by itself, with no silence, while another app was opening over TinCan. The app then went to the background, and audio kept playing.
  - A file was fetched, stored and played. Both runs measured 2.99x when 3x was asked (over 14 s), and 0.51x when 0.5x was asked (over 6 s and 13 s).
  - The app was ended while playing. After reopening it, the results of every check were there. JavaScript's last timestamp was 0.2 s before the last native record in the first run, and 1.2 s after it in the second. **Copy everything** put them all on the clipboard.
  - The second run found that a check's results included the last moments of the check before it. That was fixed afterwards, with a test. The Swift has not changed since that run. Only the results screen's code, a comment, and documents have.
- **Web build unchanged**: all 10 files of `npm run build` are byte for byte what the integration branch builds, with and without a made-up configuration. `import()` behind the build's mode does that. A plain import of Capacitor, or using `IS_IPHONE_APP` for that check, did not. A test checks that the web build has no test screen or Capacitor code.
- **Removing the test screen**: following the steps in `src/audioSpike/index.tsx` on a copy left a web build identical to before, and passed lint and the type check. The Swift left after that was not compiled.
- **Tests**: `npm run check` (726 tests) and `npm run build` pass here on the merged code. Repeating all the tests here, two existing tests timed out together in 2 of about 30 full runs, with this computer under heavy load: "saves at most once every 60 seconds during continuous playback" and "keeps the order through many moves into the same gap". This ticket doesn't change either. Their files passed 8 of 8 runs on their own, and passed in every CI run.

**A simulator does not answer any of the questions.** It doesn't lock or suspend an app as a phone does, so its gaps in JavaScript's timestamps say nothing about question 3. A tone can't show how speech sounds.

**Not shown, and left for the owner's checks**

- Everything on a phone: questions 1 to 3, sound, starting an item just as the phone locks, and the lock screen's title with its play and pause buttons. The simulator could not be locked.
- Real episodes: addresses that redirect, MP3 files, choosing from the list of episodes while signed in, and how each kind is stored. iOS is expected to refuse plain `http` addresses.
- The audio session on a phone. In the simulator, iOS sent none of its new notifications when the session was activated. So native code also records its own activation, and the older interruption notification. What a phone sends will be in the records.
- How long after locking iOS reports it. Until then, the records say "phone not locked".
- The signed build (ticket 01 is waiting for the Apple account).

**Known limits**: the records file has no size limit until ticket 06. The app records each launch and each time it goes to the background even when the test screen is not used. A check that is cut off by starting another loses up to its last 10 seconds. Now that background audio is on, the normal app's web player may keep playing when the phone locks. This has not been tried, and it is not what this ticket tests.

**The owner's checks, in this order**

Nothing here needs a Mac or a code change. Allow about two hours, one of them with the phone locked and left alone. Results stay on the phone if iOS ends the app, and when the app is updated. **Deleting TinCan deletes them.**

*Get the build*

1. Finish ticket 01's owner steps first. Don't merge this ticket's pull request. If its branch is older than the workflow on `main`, ask for it to be updated.
2. GitHub → Actions → iPhone release → Run workflow → branch `ticket/02-native-audio-spike`. **Record** the time you pressed it, when the run turned green, when TestFlight offered the build, and when it opened on the phone. That is the time from starting a build to running it on the phone (question 4). A failed build counts too: record how many there were.

*Prepare*

3. Check that the phone has a passcode, and unlock it once after any restart. iOS reports the phone as locked only when it has one.
4. Turn on a Focus that silences calls and alarms. Charge the phone past 50% or plug it in. Turn the volume up. Swipe any other audio app away.
5. Open TinCan and sign in. Tap **Audio test**, top right. The page loads again and shows "Audio test". The Player section should say "Nothing loaded". If it says "Native code has not answered" for more than a few seconds, **stop and report it**.
6. Under Items, choose the first and second items. Choose two episodes longer than 40 minutes, from different podcasts. Episode lengths are in the list. If there is no list, paste the address of each audio file. It must start with `https://`.
7. Tap **Store the first item on the phone** and keep the app open until it says "Stored on the phone" with a size. **Record** the size. If it fails, choose another first item.

*Check A: a two-minute rehearsal*

8. Set "Minutes of the first item to play" to `1`. Tap **Start: an hour locked**. Expect: sound within a few seconds, one minute from the end of the first item.
9. Lock the phone at once. Wake the screen without unlocking. Expect: the first item's title. Press pause there: the sound stops. Press play: it starts again. **Record** all three.
10. Leave it locked until the second item has played for 30 seconds. Expect: it starts with nothing pressed, and the lock screen shows its title. **Record** both. Don't press play after the first item ends, or the report says "NOT by itself".
11. Unlock, return to TinCan and tap **Refresh** under Results. Expect: "second started BY ITSELF", "phone locked", and "Longest playback with the phone locked" of about a minute or more. If it says the phone was not locked although it was, **record** that: the app being in the background is then the only evidence.

*Check B: an hour locked (questions 1 and 3)*

12. Set the minutes to `30`. Tap **Start: an hour locked** and wait for sound. It goes back to 1x by itself.
13. Lock the phone and note the time. **For at least 65 minutes, don't unlock it, press anything, connect or disconnect headphones, or use the app.** Expect: the second item starts after 30 minutes. Listen then if you can, and note any silence. Both items must be long enough to play throughout.
14. Wake the screen without unlocking. **Record** whether there is still sound, and the title shown. Unlock, open TinCan, and wait 10 seconds. If the normal app shows instead of the test screen, **record** that (iOS may have ended the app), and tap **Audio test**.
15. Tap **Refresh**, then **Copy everything**. Paste it into a note and save it. Expect for question 1: "second started BY ITSELF" with "phone locked", and "Longest playback with the phone locked" of 1:00:00 or more. For question 3, **record** the line "In the background … JavaScript ran for …" and the gaps under it. Any answer to question 3 is fine. The spec already assumes JavaScript stops. **Record** every error, "ENDED" line and "No native records" line.
16. If a call or anything else interrupted it, or you touched the controls, run check B again. This first cut does not start again after an interruption: ticket 08 adds that.

*Check C: play, then lock at once*

17. Choose a first item you haven't played here. Swipe TinCan away, open it, and tap **Audio test**. Turn Wi-Fi off and use mobile data, which gives iOS longer to suspend the app while the item loads.
18. With a finger on the side button, tap **Start: play and lock at once** and lock the phone straight away. Wait a full minute. **Record** whether sound starts, and after about how many seconds.
19. Unlock, and tap **Refresh**. "first started … (app background …)" means it started after you locked the phone. "app active" means it started before: try again with another new item, up to three times. If it always starts first, **record** that. "Nothing played" means it did not start. **Record** that too. Turn Wi-Fi back on.

*Check D: the stored file (question 2)*

20. Turn on airplane mode, with Wi-Fi off too. Choose **3x**, then tap **Start: stored file**. Expect: speech at three times the speed, at its normal pitch. Let it play for a minute, then lock the phone for a minute. Unlock.
21. Choose **0.5x**. Do the same. Use the slider too, and try 1.25x. **Record** for 3x and 0.5x: whether it played, and how it sounded (clear, choppy, wrong pitch).
22. Turn airplane mode off. Tap **Refresh**. Expect: "stored at 3x: measured" between 2.85x and 3.15x, and "stored at 0.5x: measured" between 0.47x and 0.53x, each over at least 60 seconds. **Record** the measured speeds.

*Check E: the evidence survives*

23. Tap **Start: an hour locked** and lock the phone for a minute. Unlock it, swipe TinCan away, open it, and tap **Audio test**. Expect: the results of every check are still there, and this one says the app had "ENDED". Here it was you.

*Finish*

24. Tap **Copy everything** again, and save it. If it is too long to paste somewhere, **Copy summary** has the facts and the events without the regular records. Show titles and addresses appear in it, so remove any you don't want in this public repo. Send it with the results to the agent, or paste the summary below.
25. Swipe TinCan away before using the normal app again. Until then, the lock screen's buttons still belong to the test.
26. Give your **verdict on question 4**: after the number of cloud builds and the times recorded here, is writing Swift this way tolerable?

**Pass**: check B reaches an hour locked and the second item starts by itself, and check D plays at both speeds. Whether it passes is the owner's decision. Check C and question 3 are recorded either way. After that, one session ticks the remaining criteria, writes ADR 2 and revises the tickets, or records the failure. Only then is the pull request merged.
