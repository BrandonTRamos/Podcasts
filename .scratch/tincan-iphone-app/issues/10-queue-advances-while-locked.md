# 10: Queue advances while locked

**What to build:** On the iPhone app, the next queued episode starts by itself when one ends, with the phone locked, every time. The iPhone's player hands the upcoming queue to native code, which advances without JavaScript. Marking the finished episode played is ticket 11. (Spec: Player, Native audio; stories 33 to 37, 41.)

**Blocked by:** 04, 05, 06, 07, 09

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** ADR 1, ADR 2, `docs/iphone/listening-changes.md` and `docs/iphone/native-audio.md`: JavaScript can stop within a second of the app leaving the foreground. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] Whenever the iPhone's player is told the upcoming queue, it hands it to native code
- [x] When an episode ends, native code starts the next one without JavaScript
- [x] Each queued episode starts from its saved position
- [x] The lock screen shows the new episode's artwork and titles after an advance
- [x] The lock screen offers a next button exactly when something is queued, and it works
- [x] Skipping to the next episode, from the app or the lock screen, keeps the place in the one left. While locked, that is a change stored as in ticket 09
- [x] A queue change made in the app while an episode plays takes effect for locked playback
- [x] When the queue is empty, playback stops at the end of the episode
- [x] On return, the app shows the episode now playing and its position
- [x] Each advance is a line in the playback log
- [x] A queue change made on another device while the phone is locked is not seen until JavaScript next runs; that is accepted and noted in the README
- [x] Tests drive the whole app over the fake native bridge: every queue change reaches native code, and an advance native code reports shows on screen
- [x] The Swift that orders the queue has unit tests that run on the macOS runner
- [x] On the phone: the queue advances three times in a row with the phone locked. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. **Nothing here has been tried on a phone.** How it works, what was measured on a Mac and what ticket 11 needs are in `docs/iphone/listening-changes.md`. What happens if something interrupts as one episode ends is in `docs/iphone/interruptions.md`.

**Not ticked**, as only a phone can show them. All are built:

- Native code starting the next episode while locked, **from its saved position**.
- The new episode's artwork and titles on the lock screen. They are shown by the same code as before. A picture that wasn't kept with a download is fetched only once its episode is loaded.
- The next button: whether iOS draws it, when it is on, and whether it works.
- A skip keeping the place in the one left, stored while locked. The fake stores it, and tests show it being saved. The app's own skip (`next`) is tested too, but no screen has a button for it.
- A queue change made in the app being followed while locked. The tests show only that native code gets it.
- Stopping at the end with nothing queued, what the app shows on return, and each advance's line in the log. Tests over the fake cover the first two, but not Apple's player. The line (`moved on`) is only compiled.
- The phone check.

`QueuePlayer.swift`, `LockScreen.swift` and `AudioPlugin.swift` are only compiled. `UpcomingQueue` and the change to `Recovery` have unit tests.

**Decided, and why**

- **Apple's player never moves on by itself.** It pauses at each end, and native code changes its file. On a Mac, left to itself, it dropped files that failed without a word. It also changed its file up to 14 s after the end. And it would start the next one without ticket 08's check of the output. **The cost is a longer gap on a slow network**: 3 s at 64 KB a second on the Mac, where the player by itself had none. **The spike's advance on the phone was by the player itself, so it doesn't show that this way works while locked.** Background time is asked for at the end, and held until the next one plays. What to look at if that fails is in the notes.
- **The next file is moved to its place before the player has it**, with no completion handler. On a Mac, that always started in the right place. Moving it only once it was ready didn't: at 3x, the player said that it was playing at 0:00 first. It isn't played until it is ready and says that it is in its place, so this doesn't depend on that working.
- **It is fetched ahead only in the last 2 minutes of listening.** Earlier, the address that a host redirects to could stop working before its turn.
- **An episode that fails is never finished, and the next doesn't replace it.** In the web's player, an episode from the queue whose file fails shows as failed, and nothing plays after it. This does the same. If it fails while being fetched ahead, it stays next, and is loaded afresh at its turn. **One difference**: if the network is at fault, an episode that follows an end keeps being tried, as nobody may be looking.
- **The place left is never read from another episode's file.** The player's position counts only if its current file is the loaded episode's.
- **A queue is given only once the stored changes have been read and taken.** If they can't be read, native code keeps its old one. Each queue names the events that it takes account of. Native code leaves out whatever any other event took, so a late queue can't put back a finished or passed-over episode. One that is queued again stays. A read that took over 5 s is done again, as JavaScript was probably stopped meanwhile. In a test, acting on that read gave native code an older place.
- **JavaScript deals with ends and with what was taken from the queue**, with the times that they happened, as it did before. This replaces `endedAt` and `endHandled`. An end is no longer lost if the episode is moved or played again before JavaScript runs. Native code keeps each event until the backend has what it changed, but **only for as long as the app runs**. `QueuePlayer.happened` is where ticket 11 stores them.
- **If something stopped the last one, the next one is loaded and left paused.** The player's own pause at the end doesn't count. An interruption that is open can still carry on, with the next one. A lost output can't. If iOS says why only after the end, the next one can be heard for a moment before it is paused.
- **Next plays even from a pause**, as on the web. It is on only with another episode to move on to. The web's is also on if only the loaded episode is queued, when it would play nothing.
- **Both skip buttons stay on with next.** iOS may draw only one pair. Only the phone can show what it draws, and then the owner chooses.
- **Stored copies** are used as ticket 13 does, and looked for again at each episode's turn.
- **`takenFromQueue` works before this device knows what is queued.** Otherwise, a page that iOS loaded again could lose it, and play the episode again (shown by a test). `dequeue` no longer takes a time, as nothing gave it one.

**The web build**: compared with `fe43dc9` without a configuration, 3 of its 10 files differ: the script, and the page and service worker, which hold its name. The script has one difference: the web's player gives `takenFromQueue` the episode, not just its ID, and the change is saved even if this device doesn't know that the episode is queued. The web's player only takes what the app has just told it is queued, so **the web app does the same as before**. `dequeue` has also lost its unused time. Not compared with a configuration.

**One of ticket 13's tests changed**: "moves on to the stored copy of the next queued episode…" ended the episode before the new queue could reach native code. It now waits for native code to have the copy, so it checks that too. On the phone, native code also looks for the copy itself.

**A temporary workflow** ran `AVQueuePlayer` on a macOS runner twice, with made-up silent files and no secrets. It ran only on pushes to this branch and has been removed. Its commits are in the notes.

**Not verified, and only a phone can show it**: everything not ticked, and the list in the notes ("Not known until a phone shows it").

**For the owner to try** (a build of this branch, with Automatic Updates off). It needs four episodes, A to D. They can be long: before each lock, A is moved to near its end, and B and C are left near theirs first. No lock is longer than about two minutes.

1. **Get ready.** At 1x, play B, move it to about 30 s before its end and pause it. Do the same with C. Play D to a place well in, such as 10 minutes, and pause it. Don't download any of them. Queue B, C and D in that order, then play A and move it to about 30 s before its end.
2. **Three in a row.** Lock the phone at once, with the screen turned away, and leave it locked for about two minutes. It should move on to B, then C, then D, with no touching. **Each must start at its saved place and never at the beginning, even for a moment.** Note any silence between them. D should be heard from its 10-minute place, and play on for a few seconds. Before unlocking, look at the lock screen: it shows D's titles, artwork and position.
3. **On return**, the app shows D playing, at the place heard. A, B and C are marked played, and the queue is empty.
4. **The next button.** Queue A and B, and lock the phone. Note which buttons are on the lock screen and in Control Center, and whether next is one of them. If it is, press it. Then try the headphones' next (two presses on AirPods), even if there is no button. Each time it works, the next episode plays. Open the app: the episodes left keep their places. With nothing left to move on to, next has gone.
5. **A change to the queue.** With A playing and B queued, make C play next, then move A to about 20 s before its end and lock the phone at once. C plays, and not B. Then remove what is left in the queue, move C to near its end and lock again: it stops at its end.
6. **Paused as it ends.** If it is easy, with headphones: move an episode to about 10 s before its end, with another queued, and lock. Take the headphones out as it ends. Nothing plays from the phone's speaker.
7. **Skip past the end.** Give B a saved place well in, such as 10 minutes, and pause it. Queue B and play A, then move A to about 20 s before its end. Tap skip forward quickly in the app, until A ends and once more. B starts at its 10-minute place, or 30 s past it if the last tap came after B showed. It must never start near where A was. Do it twice.
8. **Back, just as it ends.** With B queued, move A to about 10 s before its end, and tap skip back as close to the end as possible. Either A plays on from there, or B plays. **Neither may be left paused.** Try it up to three times, as it is hard to time.
9. **Next, near the end.** With B queued, move A to about a minute before its end. Let it play for about 15 s, then press next, on the lock screen or headphones (step 4 shows which works). B plays. Its `moved on after=skip` line in the log should have `fetched-ahead=true`.
10. **Copy the playback log** from Settings. Each advance should have `ended`, `taken from the queue`, `moved on after=end`, then `playing`. Compare the times of `ended` and `playing`, and look for `background time ran out` and `player moved on by itself`. Presses of next have `remote control control=next`. Look also for `not done, as another episode is loaded`, and `window disconnected`. Keep the log out of the repo.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Steps 2, 5, 6, 7, 8 and 9 are timed, so give each whole. If a build can't be made until later, check first that the episodes used are still unplayed.

### 2026-11-29: after the review of the integration branch

No phone has run any of this. Steps 7 to 9 above are new. What was step 7 is now step 10.

- **A command could be done to the wrong episode**, if JavaScript sent it before hearing that native code had moved on. One more skip forward as A ended moved B, and stored that as B's place. If B was shorter, it could be marked played after 5 s. Play could give B the stored copy of A, so A was heard as B. A place from another device could move B, a press of next could pass over it, and deleting A's download could stop it. Each command but pause now names its episode (ticket 05's note). Nine new tests hold back what native code reports, and cover every such command, and playing an episode that native code had just moved on to. Except for that last case, each one fails if the fake leaves out the check of the episode. The Swift check has unit tests, and `QueuePlayer` is only compiled. Pause pauses whatever is loaded, so in that moment it pauses the next one where it starts. Its test failed while pause named an episode too. **The cost is that any other press made in that moment does nothing.**
- **A page that didn't know what was queued could empty native code's queue**, if iOS loaded it again with no saved copy of the queue and no network. It now waits until the app knows what is queued, but only while native code still has a queue from before the page. Four new tests cover that, a queue known to be empty, and one added to when native code has none, or has none left. The first failed before the change. The one for none left failed on the first version of it. The other two guard what worked. **So the first criterion now means: once the app knows what is queued, if native code still has an earlier queue.** It stays ticked. An old saved copy can still replace native code's queue: see the notes.
- **A skip while playing threw away the file fetched ahead**, so the next one started more slowly. Only compiled, so step 9 looks for it.
- **An episode moved just as it ended was left paused**, as the player's own pause at the end was taken for one that nobody asked for. It now plays on from where it was moved. Whether to play on is a decision with unit tests, and the rest is only compiled. Step 8 tries it.
- What decides whether to play on after an end has moved from `UpcomingQueue` to `Place.End`, with its unit tests.

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**None of this ticket's steps was tried on the phone.**

**Accepted without being tried:** all of it. **Above all, whether the queue moves on with the phone locked.** The spike's check doesn't show that, as Apple's player moved on by itself there, and here our code does it. If episodes stop at their end with the phone locked, start here. Also the gap between episodes, the next button, changes to the queue, and the three cases that the review added.
