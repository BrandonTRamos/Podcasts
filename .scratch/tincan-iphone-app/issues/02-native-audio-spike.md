# 02: Native audio spike

**What to build:** A first, minimal cut of TinCan's own Swift audio plugin, behind a bare test screen that only the iPhone app shows. It exists to answer four questions on the owner's phone before any real work depends on the answers. The test screen is thrown away; the plugin is the seed of the real one if the spike passes. This ticket is a gate: see "Order of work" in the spec.

**Blocked by:** 01

**Status:** done

**Where the code is:** pull request #76. The plugin is kept. Ticket 05 removes the test screen.

**Human steps:** the owner installs the build, runs each check on the iPhone and reports what happened. Stop and say exactly what to do for each check.

The questions:

1. Does native audio play, and advance to the next item by itself, with the phone locked for about two minutes? (It was an hour until 2026-11-29: see the comment "the hour locked is dropped".)
2. Does a file stored on the phone play at 3x and at 0.5x?
3. Does JavaScript in the shell keep running while the phone is locked and native audio plays, and if so for how long?
4. Is writing Swift with no local compiler, through cloud builds, tolerable?

- [x] The plugin is Swift in this repo, compiled by the pipeline from ticket 01; no community or paid audio plugin
- [x] The test screen can queue a remote episode followed by a second item, and a file stored on the phone, and set the speed
- [x] With the phone locked for about two minutes, playback continues and the second item starts by itself (question 1). The longest unbroken lock was 79 s, and the owner passed the spike on that
- [x] Play pressed and the phone locked at once: the item starts, or it does not, and which is recorded
- [x] The stored file plays at 3x and at 0.5x (question 2)
- [x] JavaScript writes a timestamp every few seconds to somewhere that survives; after the two minutes locked the test screen shows any gaps, which answer question 3 for that long only
- [x] The lock screen shows a title, and play and pause work from it
- [x] The number of cloud builds this ticket took, and the time from push to running on the phone, are recorded (question 4)
- [x] Results and the owner's verdict on question 4 are recorded under `## Comments`
- [x] Pass: ADR 2 is written with what was measured, and tickets 05 to 17 are revised wherever a measurement contradicts them (they were written before it). Fail: that is said plainly, the tickets not yet done from 05 on are set to `wontfix` with the reason (the web-only prefactors 03, 04 and 12 stand either way), and the React Native fallback goes back to the owner for discussion

## Comments

### 2026-11-28: the code, and the owner's checks

The plugin and the test screen are built, but **nothing has run on a phone**: the owner's Apple membership is pending. This branch doesn't change the status: `ready-for-human` is what the integration branch set, as what is left is the owner's. Only criteria shown to be met are ticked: the first by the cloud builds, and the second by the tests and in a simulator, with a test file and not a real episode. The rest wait for the owner's checks below, and so do the pass or fail decision, ADR 2 and any change to tickets 05 to 17. **The pull request must not be merged before the owner's checks and verdict.**

**What was built**

- **Plugin** (`ios/App/App/`): `QueuePlayer.swift` around `AVQueuePlayer`, and `AudioPlugin.swift` for JavaScript to call it. There is no third-party audio code. It takes remote and stored items, plays from 0.5x to 3x and advances by itself. The lock screen gets a title, and play and pause. The audio session is spoken-audio playback, not mixed with other audio. Background audio is on. While an item loads, it asks iOS for background time, so a play followed by a lock has time to start. Starting again after an interruption is left to ticket 08.
- **Native evidence** (`AudioRecords.swift`): a file on the phone that Swift writes. JavaScript can't write records of its own, but it gives the name of each check to record, and the test screen can clear the file. Each record is saved to storage as it happens. It holds each launch, with its build number; the app becoming inactive and active again; the app going to the background and coming back; the phone locking (iOS reports this only with a passcode); each play, pause, speed change, end, advance, stall and failure; audio session and output changes; and, every 10 seconds while playing, the item, position, speed, buffer, output and volume.
- **JavaScript's evidence** (`src/audioSpike/timestamps.ts`): a timestamp every 5 seconds in web storage, apart from the native file. Writing one calls no native code. Native code never sends JavaScript events, and the screen asks native code nothing while hidden. So neither can keep the other going.
- **Results**: what played, the advance, silences, speeds, missing records and relaunches come from the native records alone. Speed is worked out from how far the position moved, not from what the player says. The first sound is compared with when the app was left and came back, and when the phone locked and unlocked, by the records' times. The state written in a record (`app`, `locked`) can be from after what it records. Where those can't settle it, the report says UNCLEAR and why. Playback is not counted as unbroken across an unlock or a relaunch. JavaScript's timestamps are shown for each time in the background: whether it ran throughout, stopped, paused and resumed, or ran slowly, with its gaps. The page loading again is shown too, as JavaScript writes a `launch` line whenever the test screen opens. Capacitor reloads the page if iOS ends its web process, which makes no native launch record. The screen copies a summary, or everything, through native code.
- **Test screen**: only the iPhone build has it, behind an **Audio test** button. It opens on a fresh page, without the web player, so no web audio runs beside it. How to remove it is at the top of `src/audioSpike/index.tsx`. The plugin stays.
- **iOS 27**: it replaces the notifications of interruptions that most examples use. The plugin records the new ones. Ticket 08 needs them too. The details are in `docs/iphone/native-audio.md`.

**Cloud builds so far (question 4)**

"Push to compiled" runs from `git push` to the end of `xcodebuild`, and includes the Linux job before it. Each push to the pull request makes one unsigned build. No build has failed. None has been installed on a phone.

| # | Commit | What | `xcodebuild` | Push to compiled | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | de6ca9b | First Swift | 32 s | 110 s | Compiled, with 7 warnings: 6 about APIs deprecated in iOS 27, 1 about concurrency |
| 2 | 6214e90 | iOS 27's APIs, and the test screen | 45 s | 115 s | Compiled, no warnings |
| 3 | 6214e90 | The same, for a simulator | 56 s | 127 s | Compiled, then run |
| 4 | 7788c48 | More session records, and the merged branch | 53 s | 131 s | Compiled, no warnings |
| 5 | 7788c48 | The same, for a simulator | 60 s | 130 s | Compiled, then run |
| 6 | d1bd364 | The owner's checks written down. No Swift changed | 60 s | 138 s | Compiled, no warnings in the Swift |
| 7 | 49d27db | Review fixes to the report and the owner's checks. No Swift changed | 37 s | 115 s | Compiled, no warnings in the Swift |

Pushing the rest of the review fixes makes build 8. No Swift changed there either. A commit can't hold its own build's time, so it and the time of that push are in the pull request's description. Count any later push too, and record when it was pushed there, and each signed build the owner starts (step 2). Each simulator run took 11 to 13 minutes in all, mostly starting the simulator. Push to running on the phone is not measured.

**Shown so far**

- **Compiled** in the cloud, as above. The check of the built app now also checks background audio. Capacitor's helper for adding Swift files to the project file works (build 1), but leaves junk in it, which was tidied.
- **In an iOS 27.0 simulator** (twice): an unsigned Release build, with a made-up tone, served from the runner itself. For those builds only, plain `http` was allowed and a script pressed the app's own buttons. Both runs used a temporary workflow with no secrets or environment. It has been removed.
  - The **Audio test** button opens the screen, and JavaScript reaches both plugins.
  - A remote item started at the chosen place. The second started by itself, with no silence, while another app was opening over TinCan. The app then went to the background, and audio kept playing.
  - A file was fetched, stored and played. Both runs measured 2.99x when 3x was asked (over 14 s), and 0.51x when 0.5x was asked (over 6 s and 13 s).
  - The app was ended while playing. After reopening it, the results of every check were there. JavaScript's last timestamp was 0.2 s before the last native record in the first run, and 1.2 s after it in the second. **Copy everything** put them all on the clipboard.
  - The second run found that a check's results included the last moments of the check before it. That was fixed afterwards, with a test. The Swift has not changed since that run. Only the results code, comments and documents have. The simulator runs did not use the report as it is now: its changes since are covered by the tests alone.
- **Web build unchanged**: all 10 files of `npm run build` are byte for byte what the integration branch builds, with and without a made-up configuration. `import()` behind the build's mode does that. A plain import of Capacitor, or using `IS_IPHONE_APP` for that check, did not. A test checks that the web build has no test screen or Capacitor code.
- **Removing the test screen**: following the steps in `src/audioSpike/index.tsx` on a copy left a web build identical to before, and passed lint and the type check. The Swift left after that was not compiled.
- **Tests**: `npm run check` (771 tests) and `npm run build` pass here on the merged code. Repeating all the tests here, two existing tests timed out together in 2 of about 30 full runs, with this computer under heavy load: "saves at most once every 60 seconds during continuous playback" and "keeps the order through many moves into the same gap". This ticket doesn't change either. Their files passed 8 of 8 runs on their own, and passed in every CI run.

**A simulator does not answer any of the questions.** It doesn't lock or suspend an app as a phone does, so its gaps in JavaScript's timestamps say nothing about question 3. A tone can't show how speech sounds.

**Not shown, and left for the owner's checks**

- Everything on a phone: questions 1 to 3, sound, starting an item just as the phone locks, and the lock screen's title with its play and pause buttons. The simulator could not be locked.
- Real episodes: addresses that redirect, MP3 files, choosing from the list of episodes while signed in, and how each kind is stored. iOS is expected to refuse plain `http` addresses.
- The audio session on a phone. In the simulator, iOS sent none of its new notifications when the session was activated. So native code also records its own activation, and the older interruption notification. What a phone sends will be in the records.
- How long after locking iOS reports it. Until then, the records say "phone not locked". So the first sound is compared with the app going inactive and to the background too. A start within a second of those is UNCLEAR. An item that did not start counts as a failure only after at least 30 seconds away. That second, those 30, and the 5 allowed around returning are estimates, not measurements.
- Whether iOS ends the web process while the phone is locked.
- The signed build (ticket 01 is waiting for the Apple account).

**Known limits**: the records file has no size limit until ticket 06. The app records each launch, each change of its state, and each lock and unlock, even when the test screen is not used. The records can't tell whether iOS or the owner ended the app. Timestamps are written only while the test screen is open. A check that is cut off by starting another loses up to its last 10 seconds. Now that background audio is on, the normal app's web player may keep playing when the phone locks. This has not been tried, and it is not what this ticket tests.

**For ticket 06**: the text of an error in these records can contain an episode's address. Ticket 06 must remove addresses before any of this goes in the **Playback log**, which holds none.

**The owner's checks, in this order**

Nothing here needs a Mac or a code change. No check needs the phone locked for more than about two minutes. Check A is first. The others are short, and can be done on other days. Results stay on the phone if iOS ends the app, and when the app is updated. **Deleting TinCan deletes them.**

*Get the build*

1. Finish ticket 01's owner steps first. Don't merge this ticket's pull request. If its branch is older than the workflow on `main`, ask for it to be updated.
2. GitHub → Actions → iPhone release → Run workflow → branch `ticket/02-native-audio-spike`. Check that the run's commit is the pull request's latest. **Record** its run number (such as #12), and these times, with their dates:
   - **A**: when that commit was pushed. It is in the pull request's description. If it isn't there for that commit, ask for it.
   - **B**: when you pressed Run workflow. Also record when the run turned green, and when TestFlight offered the build.
   - **C**: when that build first opened on the phone (step 3).

   Push to running on the phone (question 4) is **A to B plus B to C**. Record both, and the total. A to B is the wait between the push and the start of the run, which may be days. B to C is the build, TestFlight and installing. A failed build counts too: record how many there were.

*Prepare*

3. In TestFlight, open TinCan's page. Under App Information, **record** whether Automatic Updates is on, and turn it **off**. Otherwise a push to `main`, or the scheduled build on the 1st or 15th, could replace the test build. Find the build numbered `<run number>.<attempt>`: for run #12, `12.1`, or `12.2` if that run was run again. If TestFlight shows another build, choose this one under Previous Builds. Install and open it, then **record** time C. Don't tap Update, or merge anything to `main`, until you have finished. The page can show a newer build than the installed one, so step 11 checks the one that is running.
4. Make sure only you can interrupt it:
   - The phone must have a passcode, as iOS reports the lock only then. After any restart, unlock it once.
   - While the phone is locked in a check, **don't look at it or pick it up** except where a step says so, as Face ID could unlock it. Face ID can stay on. The results show any unlock. If the phone was unlocked too early, run that check again.
   - **Turn off every alarm, and cancel every timer**, that could go off during the checks. Do Not Disturb doesn't silence alarms. **Record** which to turn back on. Then turn on a Focus that silences calls and notifications.
   - Charge the phone past 50% or plug it in. Turn the volume up. Swipe any other audio app away.
5. Open TinCan and sign in. Tap **Audio test**, top right. The page loads again and shows "Audio test". The Player section should say "Nothing loaded". If it says "Native code has not answered" for more than a few seconds, **stop and report it**.
6. Under Items, choose the first and second items. Choose two episodes longer than 15 minutes, from different podcasts. Episode lengths are in the list. If there is no list, paste the address of each audio file. It must start with `https://`.
7. Tap **Store the first item on the phone** and keep the app open until it says "Stored on the phone" with a size. **Record** the size. If it fails, choose another first item.

*Check A: about two minutes locked (questions 1 and 3)*

8. Set "Minutes of the first item to play" to `1`. Tap **Start: an hour locked**. Expect: sound within a few seconds. **Before locking, look under Player**: the first item must be about one minute from its end. If it is near 0:00, moving to that place failed: **record** that, and tap **Start: an hour locked** again. If it fails again, choose another first item.
9. Lock the phone as soon as you have seen that, and put it face down. Don't look at it, wake it or press anything. Listen: the first item ends after about a minute. Expect: the second starts with nothing pressed. **Record** whether it did, and any silence. If it doesn't start within a minute, go to step 11 without pressing play, or the report says "NOT by itself".
10. When the second item has played for a minute, pick up the phone and wake the screen, but don't swipe up. It is fine if Face ID unlocks it now. Expect: the lock screen shows the second item's title. Press pause there: the sound stops. Press play within a few seconds: it starts again. **Record** all three.
11. Unlock, return to TinCan and tap **Refresh** under Results. Expect:
   - "on build" with the number from step 3. If it is another number, **stop**: install the right build and start again from step 5.
   - "Moving to …: got to …", without "FAILED". If it failed, run check A again.
   - "First sound: BEFORE" (here and in checks D and E). Only check C uses that line.
   - "second started BY ITSELF", "phone locked".
   - "Longest playback with the phone locked" of more than a minute. If it says the phone was not locked although it was, **record** that: the app being in the background is then the only evidence.
   - No line saying "The phone was UNLOCKED" from before you picked it up in step 10. If there is one, run check A again. Later ones don't matter.

   For question 3, **record** every line that starts "In the background", and every "JavaScript gap" line under it. That covers these two minutes only. If it ran THROUGHOUT, it may still stop later. Any answer is fine: the spec already assumes JavaScript stops. If it says "the test screen was not open", it says nothing about question 3. **Record** every error, and every line with "STOPPED RUNNING", "LOADED AGAIN" or "No native records". Then tap **Copy everything**, paste it into a note and save it. If a call or anything else interrupted it, run check A again: this first cut does not start again after an interruption. Ticket 08 adds that.

*Check B, an hour locked, was dropped on 2026-11-29 (see the comment "the hour locked is dropped"). It was steps 12 to 16. The other steps keep their numbers.*

*Check C: play, then lock at once*

17. Tap **Pause** under Player, so that the records say nothing was playing. Choose a first item you haven't played or stored here. Swipe TinCan away, open it, and tap **Audio test**. This adds "The app STOPPED RUNNING … it was paused" and "The page LOADED AGAIN" to the results of the check before. That was you, so don't record it as iOS ending the app. Turn Wi-Fi off and use mobile data, which gives iOS longer to suspend the app while the item loads.
18. With a finger on the side button, tap **Start: play and lock at once** and lock the phone straight away. Wait a full minute. Don't press anything or wake the phone. **Record** whether sound starts, and after about how many seconds.
19. Unlock, return to TinCan, **wait 30 seconds**, and tap **Refresh**. Any sooner, and an item that starts only now can still read NEVER. **Record** the whole line that starts "First sound". Go by that, not by "app" or "phone locked" in the events:
   - **WHILE AWAY**: it started with the phone locked, or the app in the background. The check worked. If "Silence or pause" lines follow, **record** those too.
   - **ONLY ON RETURNING**: it did not start until you unlocked the phone or came back. That is a real failure, not a reason to try again. **Record** it.
   - **NEVER**: it did not start, though you were away long enough and came back. If Errors is 0, that is a real failure too. **Record** it. If not, **record** the errors, then try once more with another new item, as the address may be the cause. **Record** both.
   - **BEFORE**: it started before you locked the phone, so this didn't test it.
   - **UNCLEAR**: the records can't settle it, or the check wasn't run as meant. The line says why. It is neither a pass nor a failure. **Record** it.

   After BEFORE or UNCLEAR, repeat steps 17 to 19 with another new item, up to three tries in all. If no try gives another answer, **record** that. Turn Wi-Fi back on at the end.

*Check D: the stored file (question 2)*

20. Turn on airplane mode, with Wi-Fi off too. Choose **3x**, then tap **Start: stored file**. Expect: speech at three times the speed, at its normal pitch. Let it play for a minute, then lock the phone for a minute. Unlock.
21. Choose **0.5x**. Do the same. Use the slider too, and try 1.25x. **Record** for 3x and 0.5x: whether it played, and how it sounded (clear, choppy, wrong pitch).
22. Turn airplane mode off. Tap **Refresh**. Expect: "stored at 3x: measured" between 2.85x and 3.15x, and "stored at 0.5x: measured" between 0.47x and 0.53x, each over at least 60 seconds. **Record** the measured speeds.

*Check E: the evidence survives*

23. Tap **Start: an hour locked** and lock the phone for a minute. Unlock it, swipe TinCan away **while it plays**, open it, and tap **Audio test**. Expect: the results of every check are still there. This check says "The app STOPPED RUNNING … it was playing", and "The page LOADED AGAIN". Here it was you. The records can't tell that from iOS ending the app.

*Finish*

24. Tap **Copy everything** again, and save it. If it is too long to paste somewhere, **Copy summary** has the facts and the events without the regular records. Show titles and addresses appear in it, so remove any you don't want in this public repo. Send it with the results to the agent, or paste the summary below.
25. Swipe TinCan away before using the normal app again. Until then, the lock screen's buttons still belong to the test. Then put back what you changed in steps 3 and 4: the alarms, the Focus, and TestFlight's **Automatic Updates** for TinCan. Turning updates on can replace the test build with one from `main`, so do that only once no check has to be run again.
26. Give your **verdict on question 4**: after the number of cloud builds and the times recorded here, is writing Swift this way tolerable?

**Pass**: in check A, playback continues with the phone locked and the second item starts by itself, and check D plays at both speeds. Whether it passes is the owner's decision. Check C and question 3 are recorded either way. After that, one session ticks the remaining criteria, writes ADR 2 and revises the tickets, or records the failure. Only then is the pull request merged.

### 2026-11-29: the hour locked is dropped, by the owner's decision

Leaving the phone locked and untouched for 65 minutes was not practical for the owner. Offered the hour overnight, or no hour, the owner chose the two-minute check. If longer playback turns out to have a problem, it will be dealt with then.

- **What changed**: check A, about two minutes locked with the second item starting by itself, now answers question 1. Check B is gone. The spec, this ticket's criteria and steps, and ticket 16 say so. Turning off unlocking with Face ID is no longer a step: the results show any unlock. As waking the screen can now unlock it, check A tries the lock screen's title, play and pause at the end. Checks C, D and E have not changed.
- **What is not shown before tickets 05 to 17 are built**: that playback survives more than about two minutes locked, or that a long item does, or that iOS leaves the app's web process alone for that long. Longer listening is tried in normal use once native playback is in the app. A problem that takes longer to show would be found then, and could mean redoing some of that work.
- **Question 3** is answered for about two minutes only. Later tickets must still assume that JavaScript stops while the phone is locked.
- **Ticket 16** no longer sets aside an hour. Its two items about an hour locked are now about normal use. The stories in the spec about an hour of locked listening are unchanged: that is still what the app should do.

**Where the checks are**: steps 1 to 3 are done. Build 5.1 (`85203c7`) is installed, and its times are in the pull request's description. TestFlight's Automatic Updates was on and is now off. Next is step 4. Commits after `85203c7` change only documents and the setup script, nothing in the app. So build 5.1 is still the one to test, and no new signed build is needed for them. The test screen's button is still called "Start: an hour locked", but it plays only as many minutes of the first item as are set.
- **Cloud builds**: pushing this change makes one more unsigned build, the tenth cloud build. It changes only documents and the setup script, so it needs no push to phone time.

### 2026-11-29: check A on the owner's iPhone

Build 5.1, iOS 27.2.1, over Wi-Fi, with Bluetooth headphones or a speaker. The items were two public podcast episodes of 28 and 41 minutes, pasted as `https` addresses that redirect three or four times. Times are UTC, from the native records that the owner copied out.

| Time | What |
| --- | --- |
| 14:49:07.9 | Told to play, one minute from the end of the first item |
| 14:49:08.4 | Playing |
| 14:49:12.9 | Locked, and the app in the background. Unlocked 0.7 s later, and locked again at 14:49:15.2 |
| 14:50:09.1 | The first item ended and the second started by itself, locked, with 0.0 s of silence |
| 14:50:34.2 | Unlocked |
| 14:50:47.0 and 14:50:51.6 | Pause, then play, from the lock screen (or the headphones: the records can't tell them apart) |
| 14:51:28.5 | Paused from outside the app again |
| 14:51:29.4 | Back in the app |

- **Question 1**: the second item started by itself with the phone locked. The owner says that everything looked good, that the second item started, and that pause and play worked. There were no errors. Audio played on through all 2:16 in the background, except for the pauses above.
- **Shorter than asked**: the longest unbroken lock was **79 s**, not about two minutes. It began 2.3 s after the phone was first locked, because of the early unlock, and the second item had played for 25 s when it ended. The report says 0:59 as it counts only between regular records, so it just misses the "more than a minute" in step 11. The early unlock is also one that step 11 says should not be there. Whether this is enough is the owner's decision. The agent's view is that it needs no repeat: the item changed 54 s into that lock.
- **Question 3**: JavaScript **stopped at once**. Its last timestamp was 0.2 s after the app went to the background. It wrote nothing more until the app came back, 2:16 later, while native audio played. The spec's assumption holds.
- **Not stated by the owner yet**: the title on the lock screen.
- **Time C, exactly**: build 5.1 first launched at 14:25:33.7, so B to C was 6 min 51 s. The description of the pull request has the upper limit.

**Two faults in the test screen, which is thrown away**

- **The "First sound" line can't be trusted.** The report expects iOS to report the lock some seconds after the app leaves. On this phone the lock came first, then inactive, active and inactive again within 0.1 s, and then the background. The report took the lock as the moment of leaving, and that brief "active" as coming back. So check A says UNCLEAR although sound started 4.5 s before the lock. For the same reason, a start while locked in check C could read UNCLEAR. **For check C, go by the times in the native records instead.** The player and its records are not affected, so no new build is needed.
- **"Couldn't load the latest episodes"** showed when the test screen opened the first two times. A later time, the list loaded. The cause is not known. The screen asks the backend directly and only once, without the saved copy that the normal app shows when a request fails. So the same failure may be hidden there, and needs looking into.

### 2026-11-29: check D on the owner's iPhone

Build 5.1. The stored file was check A's first item, which the screen gave as 26.7 MB. It was fetched again for this, and is 1671 s long and not 1699 s: the host probably puts different adverts in each copy. The owner was asked to turn on airplane mode with Wi-Fi off. The records can't show that, but they show `stored` as the item played, and all of it buffered at the start. There were no errors or stalls.

| Speed | Played | Of that, locked | Measured |
| --- | --- | --- | --- |
| 3x | 48 s | 19 s | **2.99x** over 48 s |
| 0.5x | 30 s | 16 s | **0.52x** over 29 s |

- **Question 2**: yes, it played at both speeds, and both are within the ranges in step 22. The owner says that everything sounded good, and that nothing stopped while locked. From the positions in the records, the player kept moving at each speed throughout, the locked time included.
- **Shorter than asked**: each speed was to be locked for a minute, and measured over at least 60 s. So this shows less than that about long listening at these speeds. "Longest playback with the phone locked: none" is because the report counts only between regular records, 10 s apart, with the phone locked. The agent's view is that it needs no repeat.
- **Question 3 again**: JavaScript did not run in any of these times in the background, of about 20 s each. Native audio played through most of the first two.
- **Not tried**: 1.25x and the slider (step 21).

### 2026-11-29: checks C and E on the owner's iPhone

**Check C: not tested. Sound started before the lock.** Build 5.1, with an item not played or stored here before. The owner was asked to turn Wi-Fi off and use mobile data, which the records can't show. The times are in seconds from the second tap below (15:00:11.9 UTC), from the native records. The report's own "First sound" line says UNCLEAR (see check A's comment).

| Seconds | What |
| --- | --- |
| -2.7 | The button was tapped. Nothing had played when it was tapped again |
| 0.0 | Tapped again, which started the same item afresh |
| 2.17 | Playing |
| 2.74 | Locked, and in the background 0.06 s later |
| 70.56 | Unlocked |

- Sound started **0.57 s before** the lock. So this doesn't show whether an item that is still loading starts once the phone is locked. The step asks for more tries after BEFORE, up to three. Only one was done. It is recorded but is not needed to pass, and ticket 16 already has the same check for the finished app. The agent's advice is to leave it to that. If it fails there, the fix is expected to be in the Swift, not in the choice of a shell.
- **More for question 1**: it then played through **68 s** locked without a break. The regular records show the position moving on 10 s every 10 s. There were no errors. The owner said that it sounded good, and took 2 to 3 seconds to start.
- **Question 3 again**: JavaScript wrote no regular timestamps from before the lock until the app came back, 70 s later. It did note that the page was hidden, 0.1 s after the app went to the background.

**Check E: partly done.** Before check C, the owner swiped TinCan away, with the player paused, and opened it again at 14:57:14. The results of checks A and D were still there, for the owner and in the copied results. Swiping it away **while it plays** was tried only in the simulator.

**Still open**: the title on the lock screen, the owner's verdict on question 4, and whether the spike passes.

### 2026-11-29: check C, second try: it starts while locked

This replaces the result of the first try above. Build 5.1, with another item not played or stored here before, after TinCan was swiped away and opened again. The button was tapped once. As before, the owner was asked to use mobile data, which the records can't show. The times are in seconds from the tap (15:04:21.5 UTC), from the native records.

| Seconds | What |
| --- | --- |
| 0.02 | Told to play. Nothing loaded yet |
| 1.27 | **Locked**, and in the background 0.1 s later |
| 2.45 | Ready, still waiting for enough to play |
| 3.66 | **Playing** |
| 56.71 | Unlocked |

- **It started 2.4 s after the lock**, while the item was still loading when the phone was locked. The regular records then show it playing on until the unlock, 55 s after the lock, with no errors or stalls. The owner sent these records without saying what was heard.
- **The report says UNCLEAR** ("the phone was unlocked, or the app was back, too soon"). That is the fault described under check A: it took the brief "active" as coming back. The times above settle it.
- **Not shown**: an item that takes much longer to load, such as on a poor connection. This one took 3.7 s, and it is one try. Ticket 16 has the same check for the finished app.
- **Question 3 again**: JavaScript wrote no regular timestamps from before the lock until the app came back, 63 s after it left. It did note that the page was hidden, 0.4 s after the app went to the background.
- **Check E again**: the results of every earlier check survived swiping TinCan away once more.

### 2026-11-29: the owner's verdict: it passes

Asked whether making iPhone changes through cloud builds is acceptable, and given the results above, the owner answered "yes, it passes", apart from no artwork on the lock screen. So **question 4 is yes**, and **the spike passes**.

- **Artwork**: the spike sends the lock screen only a title, the position, the length and the speed. Artwork was never part of it. Ticket 07 adds it, ticket 10 covers it after an advance, and ticket 16 checks it.
- **The title**: the owner's screenshot of the lock screen, during check C's second try, shows its title, "Check-C2", with a pause button, the position and the time left. It also shows mobile data, not Wi-Fi. It was taken after the copied records end, so it doesn't prove which connection the start used.
- **Question 3**: no. JavaScript stopped within about a second of the app leaving the foreground, every time audio was playing, and ran again only once the app came back.
- **Cloud builds**: ten when the owner decided, and none failed. Nine are in the pull request's description. The tenth, for `b0878a2`, was pushed at about 14:33 UTC and changed only documents and the setup script. Pushing these results makes the eleventh, which changes only documents. Build 5.1 took 14 h 26 min from the push to the start of its run, and 6 min 51 s from there to its first launch: about 14 h 33 min in all. Nearly all of that was the wait for the Apple membership and the owner.
- **ADR 2** is written, with what was not measured.
- **Tickets changed**: 05 (a save on leaving may not finish; about two minutes locked, not ten; the Latest list that failed to load), 06 (no addresses, how to tell that the app left, a size limit), 09 (a few minutes locked, not twenty) and 13 (the stored copy can differ in length from the stream). Ticket 16 changed earlier today. Nothing measured contradicts 07, 08, 10, 11, 14, 15 or 17.
- **Not done**: check E's swipe away while playing, 1.25x and the slider on the phone, and anything longer than 79 s locked. ADR 2 lists the first and last.
- **Left on the owner's phone**: TestFlight's Automatic Updates for TinCan is still off, and Do Not Disturb may still be on (step 25).
