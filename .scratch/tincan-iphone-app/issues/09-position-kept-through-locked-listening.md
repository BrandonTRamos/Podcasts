# 09: Position kept through locked listening

**What to build:** On the iPhone app, the listener's place is never lost while the phone is locked, whatever iOS does to the app. Native code records listening changes on the phone as they happen. Whenever JavaScript next runs, they are sent on through the listening store with the times they were made, so other devices catch up. This ticket covers position; episodes that finish while locked are ticket 11. (Spec: Listening changes while locked; ADR 1; stories 50, 51, 53 to 56.)

**Blocked by:** 05

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** ADR 1, ADR 2 and `docs/iphone/native-audio.md`: JavaScript can stop within a second of the app leaving the foreground. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] While playing, native code records a listening change with the position and the time: at intervals, at every pause, and when the app goes to the background
- [x] They are stored where they survive iOS ending the app, a force-quit and a restart of the phone
- [x] Nothing here depends on JavaScript running while the app is in the background
- [x] Whenever JavaScript runs (at launch, on return to the foreground, or in the background if iOS allows it), the stored changes are taken and passed to the listening store, each with its own time
- [x] The player can give a listening change the time it was made. `ListeningStore.update` already takes `changedAt`, but `SaveListeningState` and `takenFromQueue` (`src/services.ts`) have no way to pass one. Ticket 11 needs this too
- [x] A change is removed from the phone only once the listening store has it; one taken twice does no harm
- [x] A stored change older than one made on another device loses to it, and a newer one wins, as ADR 1 says
- [x] With no network, the changes wait in the listening store and are sent when it returns, as now
- [x] After iOS ends the app mid-episode, the next launch opens the episode within the recording interval of where it stopped
- [x] Tests drive the whole app over the fake native bridge: stored changes are saved to the backend with their own times; an older one loses to a newer one from elsewhere
- [x] The Swift that stores the changes has unit tests that run on the macOS runner
- [x] On the phone: after a few minutes locked, in normal use, and the app swiped away, reopening shows the right position, and the web app shows it too. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. **Nothing here has been tried on a phone.** How it works, the file's format, and what tickets 10 and 11 need are in `docs/iphone/listening-changes.md`.

**Not ticked**, as only a phone can show them:

- **Native code recording the place** at intervals, at every pause and as the app goes to the background. `QueuePlayer.swift` does this, but it is only compiled. Its timer works as the spike's did, which kept running while locked.
- **The changes surviving** iOS ending the app, a force-quit and a restart of the phone. In the unit tests, a new store reads what an earlier one wrote. A Mac can't show file protection, or what iOS does.
- **The next launch opening within the recording interval** (5 s). The JavaScript half is tested, with and without a network.
- **The phone check.**

**The two claims about `src/listening.ts` were both true.** Each had a failing test first.

- **`update` took no account of times.** A late change deleted a later one that hadn't been sent, if both set the same thing. If they set different things, the late one was sent second, so the backend dropped it. A change given a time now goes in by that time. One made now still goes last, whatever the clock says.
- **A failed save to web storage was hidden.** With web storage full and no network, removing a change once `update` had returned lost the only copy. Even a save that works may not be on the disk yet. So a change is removed only once the backend has answered every change to that episode (`whenSaved`).

**Decided, and why**

- **Native code is the only source of positions on the iPhone**, open or locked. `saved` and `savedPosition` are gone. The app's own record of the place, every 5 s, is off there too: as JavaScript started again, it could record an old place with the time then, which would win (shown by a test). Both clients still use the same screens: the player says whether it keeps the place itself (`keepsPlace`).
- **Every 5 s, only if the place has moved**, like the web's record. That also covers moving a paused episode. Pauses, the app going to the background, another episode, a stop, a failure and a lock-screen control are stored at once. A paused app can be suspended as soon as it has acted on a lock-screen control. While it plays in the open app, the backend still gets a place only every 60 s, as before.
- **Each place has the time that the player was last seen to get there**, and not when the app hears of it, which could be hours later.
- **A change replaces only a place directly before it in the same episode.** Other kinds are never replaced or reordered. Kinds that this version doesn't know are kept, so tickets 10 and 11 can add theirs without changing what is already stored.
- **A place from another device is taken up with its own command, `adopt`**, which stores nothing. With a new time, it could win over a later change. It is compared only after everything stored has been taken. An answer to a read from before JavaScript was stopped is never used for this: in a test, that undid a newer place from this phone.
- **`ended` became `endedAt`**, and JavaScript acknowledges it with `endHandled`. So an episode that ended while locked is marked played with the time that it ended. "Finished" isn't stored yet, as that is ticket 11. **Until then, if the app ends before JavaScript runs, the episode isn't marked played**, and opens about 5 s from its end.
- **Signing out forgets all that is stored**, after stopping audio. **Unsubscribing forgets that podcast's changes.** Otherwise one could be sent while the backend removes the podcast, and be left behind there (shown by a test). If unsubscribing fails, up to 60 s of the place in that podcast is lost. An expired session keeps everything.
- **`takenFromQueue` and `dequeue` take a time**, for ticket 11. Nothing gives them one yet, so it isn't tested. `dequeue` still does nothing if this device doesn't know that the episode is queued. Ticket 11 must change that: see the notes.
- **If the file can't be read or written**, changes wait in memory and are lost if the app ends first. The playback log says so, in lines with `listening change` or `stored changes not`.

**Known and left**

- While it plays in the open app, up to 60 s of places may not have been taken. If the listener then changes something else about that episode (its queue place, say), that is sent first, and the earlier place loses to it, as ADR 1 says. The next place, at most 5 s later, wins. If the app ends before then, up to about 65 s can be lost.
- If the app ends just after the backend has answered, but before the phone's copy of the library is updated, then opening it with no network can show an older place. The backend has the right one. The web app has this gap too.
- If the app ends between signing out and forgetting the changes, or they can't be removed, they go to the next sign-in. There is only one account.

**The web build**: compared with `72ed995`, 3 of its 10 files differ: the script, and the page and service worker, which hold its name. The service worker's version changed too. The script's differences are:

- `update`, as above. On the web, only the place kept when the app closed is given a time. **So the web app differs only if, at launch, that place is older than a change still waiting to be sent.** Before, the late place could delete that change or lose to it. Now they are kept in order, and the place is dropped only if the later change sets it too. The two new tests in `Offline.test.tsx` show it.
- Code that the web never uses: `whenSaved`, `resumeFrom`, the time given to `dequeue` and `saveListeningState`, and an empty `forgetChanges`, called at sign-out and unsubscribing.
- `keepsPlace`, which is false, so the place is kept as before.

With a made-up `amplify_outputs.json`, the script changes in the same way. There is no Capacitor code in either build. The integration branch alone still builds the same files as `72ed995`.

**Not verified, and only a phone can show it**: everything not ticked; whether a pause that iOS makes before it suspends the app gets the right time; how long storing a change takes on the phone; and what a sudden loss of power loses, which no test here can show.

**For the owner to try** (a build of this branch, with Automatic Updates off; about two minutes locked is the most):

1. Play an episode, and lock the phone for about two minutes. Note the position on the lock screen, then unlock the phone without opening TinCan. Swipe TinCan away while it is still playing, then open it again. It opens within about 5 s of where it stopped.
2. Open the web app. Once the phone has been open for a few seconds, the web app shows the same place.
3. Play again, lock the phone, and pause from the lock screen. Then use skip forward there. Swipe TinCan away and open it. It is where the skip left it.
4. With TinCan paused and closed, play the same episode further on in the web app, then pause it there. Open TinCan. It moves to the web app's place.
5. Turn airplane mode on while an episode plays. Play what has loaded for about 20 s, then pause and note the position. Swipe TinCan away and open it: it is in the right place. Turn airplane mode off, and the web app then shows that place.
6. Restart the phone, unlock it and open TinCan. It is in the same place.
7. Copy the playback log from Settings. It should have no lines with `listening change` or `stored changes not`. Keep it out of the repo.

A few minutes locked, as the phone criterion asks, is for normal use. The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Only step 5 is done offline, so give all of it together.

### 2026-11-29: after the review of the integration branch

- `forgetChanges` is now `forgetPodcast`, as a podcast is unsubscribed from, and `forgetAll`, as the listener signs out. With one name for both, a missing ID would have stopped playback and forgotten everything.
- All of native code's lines about these changes now start with `native listening change`, as the notes say. Two didn't.
- The player that stores the place now outlasts the app's window (ticket 05's note).

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**What was tried**

- Neither copied log has a `listening change` or `stored changes not` line, which would say that storing a place had gone wrong. **That doesn't show that a place was kept**: no run in them ended with an episode loaded.

**Accepted without being tried:** all of the steps: the place after a swipe away or a restart, the same place in the web app, a newer place from the web app, and listening offline.
