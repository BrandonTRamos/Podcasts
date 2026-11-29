# 08: Interruptions and lost output

**What to build:** On the iPhone app, playback behaves as a podcast app should when something else wants the audio or the output goes away. In the web app the browser decided these; here they are TinCan's. (Spec: Native audio; stories 44 to 49.)

**Blocked by:** 05, 06

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** `docs/iphone/native-audio.md`. iOS 27 replaced the interruption notifications that most examples use. `QueuePlayer.swift` already records the new ones. On the owner's iPhone only the "active" one has been seen, as there was no interruption. So look at what a real call and alarm send before relying on the others. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] A phone call, Siri or an alarm pauses playback
- [x] Afterwards playback carries on by itself when iOS says it should, and stays paused when iOS does not
- [x] Unplugging headphones or losing Bluetooth pauses playback; it never moves to the speaker
- [x] The silent switch does not mute playback
- [x] Starting playback stops other apps' audio; the two are never mixed
- [x] Spoken directions from a maps app pause playback while they speak, and it carries on after
- [x] Nothing rewinds on resume
- [x] The position is saved at each of these pauses. If JavaScript is stopped, that happens when it next runs. Ticket 09 covers iOS ending the app before then
- [x] Each interruption, each change of output and each resume is a line in the playback log
- [x] On return, the app shows whether it is playing or paused, correctly
- [x] Tests drive the whole app over the fake native bridge: a pause or resume that native code reports shows on screen and is saved
- [x] On the phone: a call, an alarm, unplugged headphones and the silent switch each behave as above. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. **Nothing here has been tried on a phone, and nobody has seen what it sends for a real call, alarm or Siri.** How it works, what Apple says, **each guess and what would change it**, the known limits and how to read the log are in `docs/iphone/interruptions.md`.

**Ticked**: only the app's tests. They cover a pause or resume reported while the app is open or JavaScript is stopped, what is then saved, and iOS refusing the listener the audio. Seven of the eight passed as soon as they were written, as tickets 05 and 09 had already built that, so they guard it. The eighth needed the fake to be able to refuse. **Everything else depends on what iOS really does.** It is built. The decisions (`Interruptions.swift`) have Swift tests. `AudioSession.swift` and `QueuePlayer.swift` are only compiled. The Swift tests were written with the code, so they weren't seen to fail first: there is no compiler here.

**Decided, and why**

- **The new notifications and the older one are both followed**, as either may be all that comes. They can come in any order, or twice. iOS 27's recommendation decides. The older one's end is acted on only if no recommendation comes within 1 s.
- **When it isn't clear, it stays paused**: if iOS gives no clear cause or recommendation, if it wasn't playing when it was interrupted, or if the listener paused it meanwhile. The listener can always press play.
- **After a lost output, only the listener can play it**, whichever sign comes first and even if the device comes back. While it plays, any move to the phone's speaker counts as a lost output, whatever reason iOS gives. Apple says that the reason `override` means that the app did it, and TinCan never does, so it isn't a sign of the listener's choice. So **choosing the speaker in Control Center may pause it**, and play then works. Where the sound would go is also checked before each start that the listener didn't just ask for.
- **Every pause that the listener or iOS makes goes through `halt`.** It stores the place, in the function that ticket 09 uses, and calls off `Recovery`'s next try. Nothing starts an episode that isn't wanted. A player that starts by itself is paused.
- **If iOS refuses to let it carry on, it isn't tried again until iOS says more.** If iOS refuses the listener, as in a call, it plays when iOS next says to resume.
- **Nothing moves the position as it carries on**, so nothing rewinds. The session is never made inactive, so as not to risk the lock screen's controls.
- **After iOS resets its media services**, the player is made again and the session set up again. It waits for the listener, as Apple says. If a file fails because of the reset, `Recovery` doesn't try it again.
- **Session notifications posted on the main thread are handled at once**, so that one from before a press on the lock screen can't undo it.
- **`paused asked=…` is now `paused by=…`**, with the cause.

**Found in review before the last push**

- If iOS suspended the app during the 1 s wait, the wait would have ended when the app was next opened, perhaps hours later, and started playback. Now nothing starts if it took over 10 s. This has a Swift test.

**Known gaps**

- **For ticket 10**: if an episode ends while locked and the headphones are then removed, opening the app starts the next one on the speaker. Native code can't tell that from the listener pressing play. Ticket 10 replaces this, and what it has to keep to is in the notes.
- If a file fails within 1 s of a pause with no known cause, and iOS takes over a second to say that it was an interruption or a lost output, it could play for a moment before being paused again.

**Not verified, and only a phone can show it**: everything not ticked; which notifications come, how many and in what order; whether iOS recommends resuming after each kind of interruption; whether the app is suspended during a long call; whether `AVPlayer` ever starts by itself; whether even a moment is heard on the speaker; whether starting or carrying on over Bluetooth briefly reports the speaker, which would wrongly pause it; whether iOS reports late that it had suspended the app, which could undo a press on the lock screen; and a real media services reset.

**For the owner to try** (a build of this branch, with Automatic Updates off). Play an episode and lock the phone for each, unless it says otherwise. Copy the log after each one:

1. A call that is declined, then one that is answered and ended after a few seconds. It pauses, and carries on only if iOS says so.
2. An alarm that rings, then is stopped. Then ask Siri something, and **dismiss its card**.
3. During a call or an alarm, pause from the headphones or the lock screen, if it offers that. It stays paused afterwards.
4. Unplug the headphones, or turn the Bluetooth device off. It pauses, with **nothing heard from the speaker**. Connect them again: it stays paused until play is pressed. Then press play with nothing connected: it plays on the speaker.
5. Turn the silent switch on, and play. It is heard.
6. Play music in another app, then play in TinCan. The music stops.
7. If it's easy: spoken directions from the usual maps app. It pauses for each one, then carries on.
8. Choose the phone's speaker in Control Center while it plays on headphones or Bluetooth. Note whether it pauses.

After each, open the app. It shows playing or paused correctly, at the place last heard. The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Each is one try, so say so. Record the order of the lines, the kind of output and the iOS version, and not the copied log. If a line doesn't come, say "not seen".

### 2026-11-29: after the review of the integration branch

- The rule about `halt` said that every pause goes through it. Those that native code makes by itself, as when it changes its file, don't. The top of `QueuePlayer.swift` and `interruptions.md` now have the rule that the code follows. The code for these hasn't changed.
- An episode moved as it ends now plays on (ticket 10's note). It starts through `startIfAble`, so a lost output still stops it, and so does any pause with a known cause.

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**None of this ticket's steps was tried on the phone.**

**Accepted without being tried:** all of it: calls, alarms, Siri, lost headphones or Bluetooth, the silent switch, other apps' audio, spoken directions, and choosing the speaker. **Nobody has seen what iOS sends for any of them.** The log has only `output changed` as the app launched, with the speaker before and after.
