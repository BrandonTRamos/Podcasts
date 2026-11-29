# 11: Episodes finished while locked are played

**What to build:** On the iPhone app, an episode that ends while the phone is locked is marked played and leaves the queue, on the phone and on every other device, as it would have had the app been open. Native code records the listening changes; they are sent on when JavaScript next runs, by the path ticket 09 built. (Spec: Listening changes while locked; ADR 1; stories 52, 53, 56.)

**Blocked by:** 09, 10

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** ADR 1, ADR 2, `docs/iphone/listening-changes.md` and `docs/iphone/native-audio.md`: JavaScript can stop within a second of the app leaving the foreground. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] When an episode ends, native code records that it finished, with the time
- [x] When the next one starts, native code records that too, and then its position as ticket 09 does
- [x] When JavaScript next runs, each finished episode is marked played, with the time it finished. Each episode started or passed over from the queue leaves it, with the time that happened. The web's player also takes an episode out as it starts, not as it ends (`takenFromQueue`). Both go through the listening store, and removing one from the queue (`dequeue` in `src/listening.ts`) has to take a time too
- [x] Several episodes finished in one locked stretch are all handled, in the order they happened
- [x] An episode marked unplayed on another device after it finished here stays unplayed, as ADR 1 says
- [x] The library, the queue screen and the in-progress list are right as soon as the app is opened
- [x] The web app shows the same once the phone has sent the changes
- [x] Tests drive the whole app over the fake native bridge: finished episodes become played and leave the queue, in order, with their own times
- [x] On the phone: after two episodes finish locked, the app and then the web app show both as played and out of the queue. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. **Nothing here has been tried on a phone.** How it works, which ends count and how one could still be missed are in `docs/iphone/listening-changes.md`.

**Not ticked**, as only a phone can show them:

- **Native code recording that an episode finished, that the next one started, and then its places.** `StoredChanges`, `UpcomingQueue`, `Place` and `EpisodeSource` have unit tests. `QueuePlayer`, which uses them, is only compiled.
- **The phone check.**

**Ticked, with limits.** These are tested over the fakes, not on a phone.

- **Leaving the queue takes a time through `takenFromQueue`, and not `dequeue`.** Unlike `dequeue`, it also works before this device knows that the episode is queued. Ticket 10 took the unused time out of `dequeue`.
- **In Progress**: an episode that has finished leaves it as soon as the stored changes are read. One that started while locked shows once the backend has its place, as on the web. That list comes from the backend, and no copy is kept, so it can't show that one with no network.

**Decided, and why**

- **An end and an episode taken from the queue are stored as changes**, in the same file as the places. `events` and `eventsHandled` are gone. Native code only counts the new ones in its state (`finishedOrTaken`), so that JavaScript reads them at once.
- **There is no `started` kind.** `taken` is stored before the episode starts, and that is all the web does as one starts.
- **Within an episode, no change is stored as earlier than one before it.** An end can be heard of late, and the phone's clock can be put back. It would then lose to a place that the backend already had, and "played" with it. JavaScript also sorts each reading by time. A test showed "played" being lost without that.
- **JavaScript never changes a time to make a change win**, as it could undo a change from another device.
- **Native code checks each new queue against what is stored**, even by an earlier run. `known` has the IDs of the stored `taken` changes that the page has given the app.
- **An end counts though the listener moves the episode, or skips, before native code hears of it.** `Place.end` compares the two times. If the episode was already being moved elsewhere, it isn't an end, unless it was being moved to its end. The old check missed an end in both of those cases.
- **A start at or past the end of a stream is handled as for a stored copy.** Once the length is known and it is to play, it goes back 5 s, or to the start if it is shorter than that. If a file ends at once with nothing played, it isn't finished. It goes back 5 s and plays on, but only once, so the queue can't get stuck. A place that the file is known to have is left alone, as Apple's player can guess a length too short. The costs are in the notes.
- **A finished episode that was the last one loaded opens at 0:00.** Before, it could open at a place from before it finished (shown by a test). Played again, it stays played, as on the web.
- **`stop` also forgets the episode loaded before**, so a late end can't be stored after signing out has forgotten everything.

**Ticket 10's test that sometimes failed was a real fault, and this ticket fixes it.** The test is "is not put back by a queue from before JavaScript knew".

- **The cause**: places and what was taken reached JavaScript by two routes. A trace of a failing run shows an episode's place, made 1 ms after it was taken, sent first. The backend then dropped the earlier "taken", as ADR 1 says. The episode was queued again, on the backend and in native code. The test passed only when both had the same millisecond. How often a phone would do this isn't known, as it depends on which answer comes first.
- **How often it failed**, run by itself with 24 busy processes: 4 of 30 runs on the untouched tip (`dacd2a5`), all with the same failure, and 1 more that only timed out.
- **The fix**: both now come by one route, in order. A new test sets the times: "stays out of the queue though its place moved after it was taken". Its case for a queue change from elsewhere failed 10 of 10 runs on that tip, and passes on this branch. The other case, coming back to the app, passed on both.
- **Afterwards**: the old test, with nothing changed in it, and both cases of the new one passed 60 of 60 runs with the same load. No retries or longer timeouts were added.

**Earlier tests that changed**: six that read `events`, five of them in `IphoneQueue.test.tsx` and one in `IphonePlayback.test.tsx`, now read what is stored. The lock-screen skip test now also expects `taken`, stored after the place. The test that sometimes failed has not been changed.

**The web build**: without a configuration, all 10 files are byte for byte those built from the integration branch. With a configuration, it wasn't compared.

**Known and left**

- If the app ended after moving on while locked, it opens with the last episode that JavaScript knew of. That can be one that has finished. The one that was playing is in In Progress, once the backend has its place. Opening that one instead would need its title and address, which can't be in this file.
- The ways that a finished episode could still not be marked played are listed in the notes. The likeliest by design is ADR 1's: any later change to that episode on another device wins, even to another field.

**Not verified, and only a phone can show it**: everything not ticked; that each end is heard of and stored while locked; and what Apple's player says for a start past the end of a real stream. How it handles a length that it guessed isn't known either.

**For the owner to try** (a build of this branch, with Automatic Updates off; about two minutes locked is the most). It needs three unplayed episodes, A, B and C.

1. **Get ready.** At 1x, play B, move it to about 30 s before its end and pause it. Queue B, then C. Play A, and move it to about 30 s before its end.
2. **Two ends, locked.** At once, go to the Home Screen and lock the phone, with the screen turned away, for about 90 s. A and B end, and C plays for about 30 s. Unlock it. **Without opening TinCan**, swipe it away in the app switcher. If TinCan was on the screen when the phone was locked, unlocking would open it, and this would not test what outlasts the app.
3. **Open TinCan.** A and B are marked played. The queue doesn't have B or C. In Progress has C, at about where it stopped, and not A or B. The player can show A, which would open at 0:00.
4. **Open the web app.** It shows the same.
5. **Replay.** In TinCan, play A for a few seconds and pause it. It starts at 0:00 and stays marked played.
6. **Copy the playback log** from Settings. A and B each have `ended`, and B and C each have `taken from the queue`. There should be no `listening change` or `stored changes not` lines, and no `ended with nothing played`. Keep the log out of the repo.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Steps 1 and 2 are timed together, so give both at once.

### 2026-11-29: after the review of the integration branch

- `eventsStored` is now `finishedOrTaken`, as it counts those and not places. Nothing stores it.
- An episode that ended, but was moved before native code heard of it, is still finished, and now plays on from where it was moved. It was left paused (ticket 10's note).

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**None of this ticket's steps was tried on the phone.**

**Accepted without being tried:** all of it: episodes that finish with the phone locked being marked played and leaving the queue, in the app and the web app. This also depends on ticket 10's advance while locked.
