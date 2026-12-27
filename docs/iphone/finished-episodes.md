# Finished, and taken from the queue (ticket 11)
**What is stored.** There is no `started` kind. Native code stores `taken` before the episode starts, and that is all that is recorded as one starts (`takenFromQueue`). Its places follow. Each change is a line of its own, as it is safe for the app to end between any two: an episode that has not been taken has not started either. For a skip, the old one's place goes first, then `taken` for each one taken or passed over. `events` and `eventsHandled` are gone.

## Ordering played state and position changes

**"Played" can't be undone by a place.** A place never says "unplayed". But a change sent after a newer one to the same episode loses on the backend, even if they set different things. A test showed a place stored first, and dated after the end, losing "played" that way. So:
- native code never stores a change as earlier than one that it has already stored for that episode. An end can be heard of late, and the phone's clock can be put back. **This is what protects an end that is read after the place has been sent**
- `takeChanges` gives the app each reading in order of time
- an end is taken at once. **What is left**: a change that the listener makes to that episode in the app before JavaScript has read the end, usually within milliseconds. If reading fails, it can be up to 60 s. If that change is sent first, the end loses to it.

**Keep them all in one list.** Ticket 10 gave JavaScript places from storage, and ends and what was taken with native code's state. So an episode's later place could be sent before the change that took it from the queue. That change lost, and the episode was queued again. The backend and native code's queue both had it. This is why ticket 10's test "is not put back by a queue from before JavaScript knew" sometimes failed. It used the real clock, and passed only if both happened in the same millisecond, as equal times are accepted. "stays out of the queue though its place moved after it was taken" sets the times. When a queue change from elsewhere comes before the page shows, it failed on ticket 10's code every time (10 of 10). As the app comes back, it passed there, because the fake answers the read of the state before the read of what is stored. A phone needn't.

**Don't change the time of an end in JavaScript to make it win.** If it were dated after another device marked the episode unplayed, it would undo that. In Swift, the difference is only as long as it takes to hear of the end, unless the clock was put back.

**Playing it again on purpose** is as it was in the web app. It stays played, its places are saved, and the next time it is opened it starts at 0:00. At launch, `cue` uses what the app says after everything stored has been taken, or 0:00, and never the place that the app gave earlier. In a test, a finished episode opened at that earlier place.

**The queue.** `setQueue` reads what is stored (`StoredChanges.taken`) and leaves out whatever a `taken` change that isn't in `known` names. So what an earlier run took is there before the first queue. JavaScript's `known` is every `taken` change that this page has given the app. It is never cut down while the page is open: an answer to an earlier read could otherwise make a queue look as if it didn't know of one. IDs that are no longer stored do no harm.

## Classifying the end of an episode

**Which ends count** (`Place.end`, with unit tests). Native code hears of an end a moment after it happens, so it compares when the end was posted with when the listener moved the episode:

| `End` | When | What happens |
|---|---|---|
| `here` | It played to its end, or the listener moved it there | It is finished, and the next one starts. A trailing Undo replay returns to its successor without another finish |
| `since` | It ended, and was moved before native code heard of it | It is finished, with the place it had before it was moved. It plays on from where the listener moved it, and the next one doesn't start |
| `elsewhere` | It was already being moved, and not to within 1 s of its end | Nothing is stored. It plays on from where it was being moved |
| `unplayed` | Nothing had played there (below) | An ordinary episode stays unfinished. A pinned replay with no seek pending may end before its first tick and return to the interrupted episode |

A trailing Undo replay never records a second completion, including for `since`. It does not take another item from either queue. Without an interrupted successor the replay stops at its end.

## Moving or starting near the end

**Playing on after a move** (`playOnWhereMoved`): the player pauses at each end, and a move doesn't start it again. So native code marks that pause as its own, keeps the episode wanted and starts it through `startIfAble`, once any move has been made. It doesn't if something known had stopped the episode (`Place.End.isToPlayOn`). Until the review, that pause was taken for one that nobody asked for, and left the episode paused. This is only compiled.

An episode that had been replaced by then (`Left`) is finished in the same cases. `stop` clears `Left`, so nothing is stored for it after signing out has forgotten everything.

**A place at or past the file's end.** Adverts can make one copy of an episode shorter than another, whether it is a stream or a stored copy. The place may also be from another device. On a Mac, the episode then ended at once. It must not be marked played for that.
- **Once the length is known** and it is to play, it goes back to 5 s before the end, or to 0 if it is shorter than that (`Place.fitting`). It isn't moved while paused, as that would be a change nobody made. Why 5 s and not the start: the listener was at the end, and still has to hear it end. **Streams now do the same as copies.**
- **That is only for a place that the file isn't known to have** (`Place.Fit`). The file has it if it played at least 0.25 s of audio there, or if the listener moved to it once the file was ready and its length known. Apple's player can guess a length too short, and without this, every pause and play past it could move the place back. Loading the file again starts this afresh.
- **If the length wasn't known, or was guessed too long**, the file can still end at once with nothing played. It goes back 5 s from the place, or from the length if that is less, and plays on (`endedUnplayed`). **If that ends at once too, it counts as an end.** Otherwise it could repeat for ever, and block the queue.
- **The costs**: an episode started less than 0.25 s before its end plays its last 5 s. If a length is guessed too short, a newly loaded file goes back to 5 s before that false end, and that place is saved once it plays. Without the first check, it would probably have ended there at once. Not tried: whether Apple's player can play past a guess that is too short.

## Persistence failures and races

**How a finished episode could still not be marked played**
- The app ends between the end and the store, or storing fails and the app ends before a later try works. The place is then at most about 5 s from the end, if it could be stored.
- The player never says that the file ended, or its file fails just before the end and recovery gives up. A failure is not an end.
- The file is taken away before native code hears of the end: the listener stops the episode or removes its download, or iOS restarts what plays audio.
- Another device changes anything about the episode after it ended. ADR 1 drops the whole change, "played" with it, by design. The same goes for leaving the queue.
- The listener changes it in the app just before the end is read (above).
- Signing out or unsubscribing before the backend has answered, on purpose.

**Known and left**
- When an episode was loaded, the app cues the last one that JavaScript knew of (`lastEpisode`). If the app ended after moving on while locked, that is an earlier one, perhaps finished, and it opens at 0:00. The one that was playing is in In Progress, once the backend has its place. Opening that one instead would need its title and address, which must not be stored here. The queue's copy in web storage may still have them.
- If the app ends after the backend has answered but before the change is removed, the next launch takes it again. With no network then, the app shows it over any later change until the backend answers. The backend is never wrong.
- While an unsubscribe is under way, native code can still move on to a queued episode from that podcast, and store that. The web's player could do the same.
