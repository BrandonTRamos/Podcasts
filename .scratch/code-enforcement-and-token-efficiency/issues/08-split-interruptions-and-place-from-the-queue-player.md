# 08: Split interruptions and the stored place from the queue player

**What to build:** Interruptions, a lost output, and keeping the place are separate from the queue player, which is left with controls and the queue. Listeners notice nothing.

**Blocked by:** 07

**Status:** done

**Spec stories:** 31, 32, 33, 37

[Spec](../spec.md)

- [x] The criteria of 07 on interface, private state, behavior and tests hold here too.
- [x] Native code still never waits for JavaScript (ADR 2).
- [x] The queue player's entry in the size list is gone if it fits in 800 lines, or lowered if not, with the reason under Comments.
- [x] The iPhone docs say where each responsibility now lives.

## Comments

**2026-12-22.** `QueuePlayer.swift` went from 1,683 lines to 1,509.
- `PlaybackInterruptions.swift` has the audio session, and pauses or carries on after an interruption or a lost output.
- `StoredPlace.swift` stores the place, checkpoints, and each episode that ends or leaves the queue.

**Why the queue player is still over 800 lines.** What is left besides the controls and the queue works on one shared state (`Loaded`): whether the episode is wanted, whether the engine has been told to play, and where the episode is.
- **Moving to the place and starting** (`move`, `putInPlace`, `moved`, `startIfAble`), what follows an end (`ended`), and what follows a failure (`fileFailed`) each read and change all three. Moving them would open that state up.
- **Whether the place may be stored** (`takePlaceChange`) reads the same state, so it stays too. `StoredPlace` asks for it.
- **Reading chapters** and **background time** could move, but are in neither this ticket nor 07.

**Native code still never waits for JavaScript**: neither new file calls it or is called by it. They ask only `QueuePlayer`, on the same actor.

The first criterion rests on the Swift tests and the unsigned compile of pull request #249, as 07 says. No Swift test was edited.

**From the review, left as it is.** The queue player still sets the file's `isOnline` and asks `willTryAgain` when the network or the app comes back. That could move into `RecordingFile`, but would reshape logic in a ticket that only moves it.
