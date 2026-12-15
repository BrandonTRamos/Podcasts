# Listening changes stored on the phone, and the queue (tickets 09, 10 and 11, 2026-11-29)

The original sections cover episode changes and the queue. The Swift file store, `Place`, `EpisodeSource`, `UpcomingQueue` and `QueuePlayer` have unit tests. Build 8.1 ran on a phone, but the owner accepted those changes without a phone check.

## Books

- `QueuePlayer` saves a separate place per book and TinCan owner. `BookPlayback` schedules a checkpoint every 60 seconds with Swift’s monotonic `ContinuousClock`. A pause, completed seek, interruption, background transition, switch or end can store a change sooner. The journal records device time for ADR 1. A failed move retains the last confirmed place.
- A change to `bookChanges` prompts another read. `iphoneBookSync.ts` sends the oldest pending change per book, then asks for the journal again. Acknowledging one change and caching the winning state happen in one rewrite. Later pending changes take precedence over a cached answer. A new sign-in can only replay its own book changes.
- A book never takes a podcast from the queue. A surviving native player can restore book Now Playing. After full eviction the app falls back to the underlying screen. The screen snapshot keeps only a flag for the book, and loading one removes the previous episode from `lastEpisode`.
- See [native audio](native-audio.md) for retries and [sign-in](sign-in.md) for clearing access.

## Sequential playback

- A `sequence` checkpoint stores the listener, podcast, episode, confirmed seconds and device change time. Successive ticks in the same episode replace one another. Distinct episodes, boundaries and clears remain pending in order. Episode history acknowledgments never remove them.
- The private Podcast row holds the sequence separately from episode history. The authenticated save verifies both references, then updates just the four sequence fields under owner, subscription request ID and time conditions. Re-following can reuse podcast and episode IDs. The optional journal field `subscription` records the request ID, or an empty string for a subscription that predates request IDs. Older journal entries without that field remain readable. A strictly later device timestamp wins. The first write wins a tie, so a retry reads back the same winner. Native changes for one show advance by at least one millisecond on this device.
- `iphoneSequenceSync.ts` sends one pending change per show at a time. If a keep is blocked, a later owned episode can sync while the original keep and history remain retryable. A clear can use the last synced episode as its verified reference. The original device time still orders each write. A response acknowledges only its original journal ID. The last response caches the winning checkpoint in the same file rewrite. A list or live event cannot acknowledge an unsent change. An accepted remote replacement detaches the old sequence without interrupting its episode, so the old player cannot advance or write over the replacement. Returning to the foreground refreshes the podcast list to catch missed events.
- A natural end with no successor writes `sequenceState: "caughtUp"` on the same checkpoint. Earlier checkpoints without that field still mean playback is in progress. A cold launch restores the finished episode paused with an empty successor list, even when the cached order already contains newer releases.
- The show page compares complete saved and feed lists with the caught-up episode ID. Only tapping the offer selects the first later episode and writes a new checkpoint at zero. If that episode is only in the feed, native playback journals its reach just like any other successor.
- A separate device-only `selection` identifies which show to restore. Starting ordinary audio or a book deselects the sequence. Switching shows preserves both places. A page joining live audio takes its state directly. On a cold launch the player uses the journal and the account's complete cached episode order to cue the sequence paused. If the complete order is missing, the app suppresses the ordinary last-episode cue and tries to rebuild the order. A failed lookup leaves the checkpoint available for retry.
- A pending start carries the native player's `selection` number. Native code checks it when applying the load on the main actor. Next, completion, replacement, stopping or detaching the sequence invalidates that number even while notifications to the page are suspended.
- The player checkpoints the start and each successor even before its first tick. It saves movement alongside history, including on pause, interruption, switch and backgrounding. A seek target may be shown before it lands. Only the confirmed move triggers a checkpoint and increments `sequenceSeeks` so the page rereads it. A canceled move, late end or replaced engine cannot advance the saved place.
- Clearing writes a replacement `sequence` record with `sequenceState: "cleared"` and a new device change time. The retained episode and confirmed seconds describe what was cleared. A missing `sequenceState` means in progress. The clear stays in the journal after sync to reject stale reads. It cannot supply a card or a cold-launch checkpoint.
- The clear command names the listener and show. For the active sequence, native audio drops its prefetch, cancels any pending retry and reports `stopsAfterCurrent`. The current episode can finish and write history, but neither a queue refresh nor an end can start another episode. An explicit load, including ordinary Play on the same episode, selects the next playback mode.

## How an episode change gets to the backend
1. `QueuePlayer.storePlace` stores the place (`StoredChanges`), if it has moved since it was last stored, or since the episode was loaded or moved by `adopt`. `hasFinished` and `wasTaken` store each end, and each episode taken from the queue, as it happens.
2. `takeChanges` in `iphonePlayer.ts` reads what is stored and gives the app each change it hasn't had, with its own time: at launch (before anything else), as the app is hidden or shown, every 60 s, and after a pause, another episode, a stop or a move that JavaScript didn't ask for. It also does so at once whenever `finishedOrTaken` in native code's state changes: something has finished or been taken from the queue. It sends no more often while playing, as each save is a write to the backend.
3. The listening store sends it, as it does any other change.
4. Once the backend has answered (`whenSaved`), JavaScript removes it by its ID.

**Why it waits for the backend.** The listening store's save to web storage can fail without a word (proven by a test). Even a save that works may not be on the disk yet: no guarantee was found that WebKit writes it before `setItem` returns. So offline, a change is kept in both places, and the next launch takes it again. Taken twice, it goes in by its own time, so it does no harm. JavaScript never takes the same change twice while its page stays open and connected.

**Native code is the only source of positions on the iPhone.** Don't save one from JavaScript: as it starts again, what it knows can be an hour old, and with the time now, it would win. For the same reason, JavaScript keeps no record of the place of its own.

**A place saved elsewhere** is compared only after what is stored has been taken, using what the app has then (`resumeFrom`). `knownPlace` is the app's place, and not where the episode was loaded: a chapter opened and paused at once must stay there. `adopt` stores nothing, as a new time on that place could win over a later change. The same goes for a newly loaded episode.

**A read can span the time that JavaScript is stopped.** Its answer then lacks what was stored meanwhile, and can come before or after the page is told that it shows again. So `adopt` does nothing while the page is hidden, and an answer to a read from before the page showed is read again (`readingsOutdated`). Without either, an older place from elsewhere replaced a newer one from here (proven by tests). Do the same for anything else that acts on what was read. JavaScript can also run again while the page is still hidden, so an answer that took over 5 s is read again too (`READING_LATE_MS`). Without that, an old answer gave native code a queue with an older place (proven by a test).

**`ListeningStore.update`** orders a change that is given a time among those still waiting. It drops one only if a later one sets all its fields. A change already being sent can't be reordered. So if JavaScript sends a change to another field first, an earlier native one loses to it, as ADR 1 says. This can happen while the app is open and playing, when up to 60 s of places may not have been taken. The next place, at most 5 s later, wins. If the app ends before then, up to about 65 s can be lost. What has finished or been taken is taken at once instead (see ticket 11's section).

**A change's time** is when the player was last seen to get to the place (`Place.takeChange`), and not when the app hears that it stopped. iOS could stop the audio and suspend the app before the app hears of it, so it might hear only hours later. If the player still said that it was playing then, and at a slightly different place, the time would be wrong. Only a phone could show whether it does. JavaScript is given whole milliseconds and writes the time with `toISOString()`, the one form used. If the backend compares them as text, `…:00Z` would come after `…:00.500Z`.

**Signing out** stops native audio and empties its queue before removing that listener’s stored changes. A failure blocks sign-in until the removal succeeds, even on relaunch. **Unsubscribing** forgets the podcast’s changes for the active account only. Call `forgetPodcast` after stopping playback, since stopping stores the place. Session expiry keeps pending changes and withdraws Audiobookshelf access. See [sign-in](sign-in.md) for the handover sequence.

**Binding audio.** `AudioPlugin.bindAccount` checkpoints the previous item on the main queue before changing `StoredChanges.episodeOwner`. A new page can join a surviving player only for the same subject. Replacing the lock-screen handlers invalidates presses already dispatched for the previous listener. The journal filters reads, position replacement, time ordering and queue removals by owner. The plugin never serves unassigned changes to the app. Swift can still read them with a nil owner for verified migration.

## Reaching an episode outside the library

The signed-in app caches the complete episode order separately under the listener’s device storage, keyed by subscription. Only a completed lookup replaces that cache. The app sends the native player the successors with `needsKeep` on feed-only entries. Native advancement writes a `reached` record before loading one of these entries, including a skip straight to the next one at zero. Prefetching writes nothing. Both the Continue listening card and a cold launch use the cached order, including the current episode’s metadata and each successor’s `needsKeep` flag. A pending keep delays history delivery without hiding the local checkpoint.

On each journal read, the app groups pending reaches by episode and asks the backend to keep each missing episode from the authenticated feed. Until that succeeds, its history stays in the journal. Success acknowledges only those reach IDs and prompts a fresh read for history. The usual `whenSaved` rule still applies to the history itself. A repeated keep can use an already stored episode even if the publisher has since removed it.

## The file
`Application Support/listening-changes.jsonl`, with `.completeUntilFirstUserAuthentication`, kept out of backups. One change a line, oldest first:

    {"id":"<UUID>","at":<ms since 1970>,"kind":"position","episodeId":"…","podcastId":"…","owner":"…","position":<seconds>}

| `kind` | Means | Goes to the app as |
|---|---|---|
| `position` | The place moved here | the position, and never "unplayed" |
| `finished` | It played to its end, which is `position` | the position and "played", in one change |
| `reached` (no `position`) | A sequence reached an unsaved episode | keep this episode before sending its history |
| `taken` (no `position`) | It left the queue, as it started or was passed over | out of the queue (`takenFromQueue`) |
| `sequence` | Confirmed `position` in this episode, ordered by listener and podcast | The show's latest pending place |
| `selection` | Empty episode ID and the active sequence's podcast ID, or an empty podcast ID for ordinary playback | Local restoration only |
| `book` | Absolute `position`, `finished`, opaque `bookId` and `owner`, with empty episode and podcast IDs | The owner’s place. A cached winner has `synced: true` and needs no further write |

Keys come in any order. Blank lines are normal: each write starts a new line, which ends one that was cut short.

**Lines already on a phone must stay readable. Add to the format, and don't change it.**
- **A new kind has the first five fields**, then `owner` and its own fields. Earlier records without `owner` must stay readable. `podcastId` is needed because `update` needs it, and the library may not have loaded. Store no titles or addresses.
- A line without those five fields is taken as cut short. It is left out the next time that the file is written afresh.
- A kind or field that this version doesn't know is kept as it is, and JavaScript leaves it there. So an older build from TestFlight can't lose what a newer one stored.
- **A position replaces the preceding position for the same episode when only independent sequence or selection records intervene.** Pending book changes remain separate until acknowledged. Other kinds between two positions keep both.
- **Within an episode, `at` never goes down.** A change that would be earlier than one already stored gets that one's time (`StoredChanges.add`). This covers everything read or stored in this run, even what has been removed since. An equal time is accepted by the backend.
- IDs are random, and not a count, so a removal can't take out a change made after the file was written afresh.

**To add a kind**: in Swift, add its fields to `Change` as optionals, and a method like `addTaken`. In TypeScript, add it to `StoredChange`, and pass it on in `give`, where unknown kinds are left. Each change goes in by its own time, so they stay in order. Add it to the fake. To keep two or more together or not at all, put them in **one line**, as one kind. Separate lines can be cut between.

**What happens when it goes wrong** (each has a unit test, but for a failure to write the file afresh):
- A file that can't be read is not an empty one. New changes wait in memory, and go after the old ones once it can be read. Until then, `read` fails, and JavaScript takes up no place from elsewhere.
- A change that can't be written waits in memory for the next try, which is at the next change or read. It is lost if the app ends first.
- A removal that fails is tried again at the next change or read. Until it works, the next launch can take that change again.
- Past 64 KB, and if at least half of it is places since replaced, the file is written afresh: a new file is synced, then renamed over the old one. After that, the old handle must not be used.
- Native code says so in the playback log, in a line that starts `native listening change`. Failures are written once, and not again until a write has worked. JavaScript's own lines say `stored changes not …`. Neither can hold an address.

**How much can be lost.** If iOS ends the app or it is swiped away, about 5 s, as each change is synced before anything else happens. **If the power is cut suddenly, nothing exact is promised.** [Apple documents `synchronize()` as writing to permanent storage](https://developer.apple.com/documentation/foundation/filehandle/synchronize()), but calls even `F_FULLFSYNC` [best effort](https://developer.apple.com/documentation/xcode/reducing-disk-writes). At a write every 5 s, an hour is about 720 synced writes of at least 4 KB each, so 3 MB or more (worked out, not measured). Apple's page advises against needless syncs and rewriting whole files, which is why changes are added to the end. If iOS ever reports too many writes, sync positions less often, but still sync every other kind at once.

## Finished, and taken from the queue (ticket 11)
**What is stored.** There is no `started` kind. Native code stores `taken` before the episode starts, and that is all that is recorded as one starts (`takenFromQueue`). Its places follow. Each change is a line of its own, as it is safe for the app to end between any two: an episode that has not been taken has not started either. For a skip, the old one's place goes first, then `taken` for each one taken or passed over. `events` and `eventsHandled` are gone.

**"Played" can't be undone by a place.** A place never says "unplayed". But a change sent after a newer one to the same episode loses on the backend, even if they set different things. A test showed a place stored first, and dated after the end, losing "played" that way. So:
- native code never stores a change as earlier than one that it has already stored for that episode. An end can be heard of late, and the phone's clock can be put back. **This is what protects an end that is read after the place has been sent**
- `takeChanges` gives the app each reading in order of time
- an end is taken at once. **What is left**: a change that the listener makes to that episode in the app before JavaScript has read the end, usually within milliseconds. If reading fails, it can be up to 60 s. If that change is sent first, the end loses to it.

**Keep them all in one list.** Ticket 10 gave JavaScript places from storage, and ends and what was taken with native code's state. So an episode's later place could be sent before the change that took it from the queue. That change lost, and the episode was queued again. The backend and native code's queue both had it. This is why ticket 10's test "is not put back by a queue from before JavaScript knew" sometimes failed. It used the real clock, and passed only if both happened in the same millisecond, as equal times are accepted. "stays out of the queue though its place moved after it was taken" sets the times. When a queue change from elsewhere comes before the page shows, it failed on ticket 10's code every time (10 of 10). As the app comes back, it passed there, because the fake answers the read of the state before the read of what is stored. A phone needn't.

**Don't change the time of an end in JavaScript to make it win.** If it were dated after another device marked the episode unplayed, it would undo that. In Swift, the difference is only as long as it takes to hear of the end, unless the clock was put back.

**Playing it again on purpose** is as it was in the web app. It stays played, its places are saved, and the next time it is opened it starts at 0:00. At launch, `cue` uses what the app says after everything stored has been taken, or 0:00, and never the place that the app gave earlier. In a test, a finished episode opened at that earlier place.

**The queue.** `setQueue` reads what is stored (`StoredChanges.taken`) and leaves out whatever a `taken` change that isn't in `known` names. So what an earlier run took is there before the first queue. JavaScript's `known` is every `taken` change that this page has given the app. It is never cut down while the page is open: an answer to an earlier read could otherwise make a queue look as if it didn't know of one. IDs that are no longer stored do no harm.

**Which ends count** (`Place.end`, with unit tests). Native code hears of an end a moment after it happens, so it compares when the end was posted with when the listener moved the episode:

| `End` | When | What happens |
|---|---|---|
| `here` | It played to its end, or the listener moved it there | It is finished, and the next one starts |
| `since` | It ended, and was moved before native code heard of it | It is finished, with the place it had before it was moved. It plays on from where the listener moved it, and the next one doesn't start |
| `elsewhere` | It was already being moved, and not to within 1 s of its end | Nothing is stored. It plays on from where it was being moved |
| `unplayed` | Nothing had played there (below) | It isn't finished |

**Playing on after a move** (`playOnWhereMoved`): the player pauses at each end, and a move doesn't start it again. So native code marks that pause as its own, keeps the episode wanted and starts it through `startIfAble`, once any move has been made. It doesn't if something known had stopped the episode (`Place.End.isToPlayOn`). Until the review, that pause was taken for one that nobody asked for, and left the episode paused. This is only compiled.

An episode that had been replaced by then (`Left`) is finished in the same cases. `stop` clears `Left`, so nothing is stored for it after signing out has forgotten everything.

**A place at or past the file's end.** Adverts can make one copy of an episode shorter than another, whether it is a stream or a stored copy. The place may also be from another device. On a Mac, the episode then ended at once. It must not be marked played for that.
- **Once the length is known** and it is to play, it goes back to 5 s before the end, or to 0 if it is shorter than that (`Place.fitting`). It isn't moved while paused, as that would be a change nobody made. Why 5 s and not the start: the listener was at the end, and still has to hear it end. **Streams now do the same as copies.**
- **That is only for a place that the file isn't known to have** (`Place.Fit`). The file has it if it played at least 0.25 s of audio there, or if the listener moved to it once the file was ready and its length known. Apple's player can guess a length too short, and without this, every pause and play past it could move the place back. Loading the file again starts this afresh.
- **If the length wasn't known, or was guessed too long**, the file can still end at once with nothing played. It goes back 5 s from the place, or from the length if that is less, and plays on (`endedUnplayed`). **If that ends at once too, it counts as an end.** Otherwise it could repeat for ever, and block the queue.
- **The costs**: an episode started less than 0.25 s before its end plays its last 5 s. If a length is guessed too short, a newly loaded file goes back to 5 s before that false end, and that place is saved once it plays. Without the first check, it would probably have ended there at once. Not tried: whether Apple's player can play past a guess that is too short.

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

## The queue in native code (ticket 10)
**This hasn't been tried on a phone, including with it locked.** `UpcomingQueue.swift` decides the order, and `Place.End` whether anything plays after an end. `QueuePlayerTests.swift` exercises the player with stand-ins for the audio session, engines and lock screen.

**Moving on**
- **Apple's player never moves on by itself**: `actionAtItemEnd` stays `.pause`. At the end, native code asks for background time, then stores what happened, then changes the player's file. `startIfAble` starts it once it is ready and in place. Background time is held all through that (`isMovingOn`, then `changed`).
- **Only an end notification makes an episode finished**, and only once. A skip, a failure, a change of `currentItem` or a start past the end doesn't (see ticket 11's section). The end and a skip can come in either order (`Left`).
- **The place of the one left is settled before the player's file changes.** `playerSeconds` isn't a number unless the player's current file is the loaded episode's, and `Place` then keeps what it had. So another episode's position is never taken for it, even if the player does something unexpected.
- **If the player moves on by itself** after all, it is paused, and it counts as a failure of the loaded episode (`currentFileChanged`). Look for `player moved on by itself, so paused`.
- **A queued episode that can't be played shows as failed, and nothing takes its place**. It left the queue when its turn came, so next or play is up to the listener. If it fails while being fetched ahead, it stays next, and is loaded again when its turn comes. If the network is at fault, an episode that followed an end is tried again (`isMovedOnTo`), as nobody may be looking.
- **What stopped the last one leaves the next one paused** (`Place.End.isToPlayOn`), but for the player's own pause at the end. `interruptions.md` has the rest. A skip is the listener's own play, so it plays even from a pause.

**The next file is fetched ahead**, once 2 minutes of listening or less are left, or the length isn't known. Earlier, a redirected address could stop working before its turn. It is moved to its place before the player has it, with no completion handler. Once it is ready, it plays only if it says that it is within 0.5 s of its place. If not, it is moved first. A stored copy that has come or gone since means loading it afresh. Artwork isn't fetched ahead. While native code moves on (`isMovingOn`), nothing is fetched or dropped: the next one has already left the queue, so its file would look like one no longer wanted. Until the review, each skip while playing threw that file away.

**A new queue from JavaScript**
- `giveQueue` is called only at the end of `takeChanges`, once all that is stored has been read and taken. If that can't be read, native code keeps the queue it has, and gets the new one at the next reading that works. The same goes if the command fails. Signing out empties it without waiting.
- **A page that doesn't know what is queued leaves native code's queue alone.** iOS can load the page again, or make a new window, beside native code that has a queue. With no saved copy (`copy:queue`) and no answer from the backend yet, the app's queue has only what was added since, or nothing. So if native code had a queue as the page joined it (`queued` in its state, or no state at all), `giveQueue` waits for `whenQueueKnown`. A queue known to be empty is given. So is one that isn't known once native code has none, or none left, as it can only add to it: offline, with web storage cleared, a downloaded episode can still be queued and plays. **What can't be helped**: an old saved copy counts as knowing, and replaces native code's queue. To do better, a page would have to read native code's queue.
- **The current file is never touched.** The one fetched ahead is replaced only if another episode is next, or its address has changed. A new place or copy is seen to when its turn comes.
- **What was taken can't come back.** Each queue says which stored changes it takes account of (`known`), and native code leaves out whatever any other one took, even in an earlier run. An episode that is really queued again comes in a queue that knows it was taken, so it stays. A change is removed only once the backend has answered, so a page that iOS loads again, or the next launch, has it too.
- **A queued episode that was left** starts from where it was left, or from 0 if it had finished, until the next queue says otherwise. The next queue is made after that place has been taken.
- Native code removes an episode that the listener plays (`load` with `play`) before JavaScript's new queue comes.
- **A command given before JavaScript hears that native code has moved on does nothing** (`ForItem`, in `capacitor-and-swift.md`), **except pause**, which pauses the next one where it starts: the listener wants silence. Before the review, one more skip forward as an episode ended moved the next one, and its place was saved there. Play could give it the stored copy of the one before. The tests hold back native code's reports (`holdReports`). **The cost is that any other press is lost**, and the listener presses again. If the next episode is from a podcast being unsubscribed from, `stop` leaves it playing: see "Known and left".
- **A queue change made on another device while the phone is locked isn't seen until JavaScript next runs.** That is accepted (README). The queue doesn't outlast the app, as iOS won't start it again to play.

**The next button** is on when there is an episode to move on to. One that is only the loaded episode doesn't count, as next would do nothing. (The web app's was on then too.) See `native-audio.md` for what iOS may draw.

### Measured on a macOS runner, not a phone (2026-11-29)
With Xcode 27's `AVQueuePlayer` and silent MP3s from a local server, one try each. **Nothing was locked or in the background, and places come from `currentTime()`, not from what was heard.** To run it again, use `.github/temporary-queue/` and its workflow. The first 17 cases are in commit `9406047`, and the rest are in `d8606c8`.

| What was tried | What happened |
|---|---|
| Moved to 300 s **before** it was added, with no completion handler | It said 300 at once, and its first place while playing was 300. That held at 3x, with a file not ready when it became current (8 s for each answer), and for an MP3 that changes bitrate |
| Moved only once ready, at 3x | **It said that it was playing at 0:00 first**: it was ready only as it became current |
| `.pause`, with the next one added | Its file was fetched ahead, but it wasn't ready until it was current. Then it took 23 to 75 ms, on this fast local connection. A paused player stayed paused |
| `.advance`, with the next one added | At 1x it was ready about 8 s before the end, and had asked for audio from its place. At 3x it wasn't |
| A server sending 64 KB a second, from 300 s | `.pause`, moving on by hand: **3 s with no sound**, as it asked for audio from its place only once current. `.advance`: none |
| `advanceToNextItem()` while paused | `currentItem` changed before it returned, and it stayed paused. While playing, the next one played at once |
| The end, with `.pause` | The rate changed to 0 with no reason given, then came the end, then the paused status. All on the main thread, within 1 ms |
| The end, with `.advance` | The end came first, with the old item still current, then the change of item. **With a slow next file, the change came 1 to 14 s later**, with `WaitingWithNoItemToPlay` meanwhile |
| A missing next file (404) | It failed at once, while the first played. With `.pause` it stayed in the queue. **With `.advance`, it became current at the end and was dropped at once, and the rate stayed at 1.** A slow file that timed out was dropped in the same way |
| The current file cut off part way, with the next one added | It stalled and stayed current, with either setting. A current file that really **fails** with another after it wasn't tried |
| Removing the next one and adding another while playing | The current one played on |
| Moved past its end | It ended at once |
| An MP3 whose length was guessed as twice what it was | The end came at its real end |

**So why `.pause`**: `.advance` had no gap, and is what the spike proved on the phone. But it starts the next file without `startIfAble`, so with no check for lost output. It also drops failed files, and doesn't say when it will change its item. **The cost is a longer gap on a slow network.** If the phone shows that iOS suspends the app between `ended` and `playing`, look at `.advance` again, but **only from when the next file is ready and in place**. It would then need all of the checks above to come after the change of item.

### Not known until a phone shows it
- **Whether it moves on every time while locked, and how long the gap is.** Compare `ended`, `moved on` and `playing` in the log. `background time ran out` or `background time refused` between them says that iOS cut it short.
- Whether an early seek gives the right **sound** in a real remote MP3. Compare what is heard with the position shown.
- Whether the file is fetched ahead while locked. `fetched-ahead=true` in `moved on` says only that the player took it.
- Whether a failing current file makes the player go on to the next with `.pause`.
- What iOS draws for next.

Found before ticket 10 and not used: zero tolerance [can take longer](https://developer.apple.com/documentation/avfoundation/avplayeritem/seek(to:tolerancebefore:toleranceafter:completionhandler:)). [Precise timing](https://developer.apple.com/documentation/avfoundation/avurlassetpreferprecisedurationandtimingkey) can load more of the file first, so leave that key out for streams. [One developer reports](https://github.com/djensenius/audiobookshelf-apple/pull/140) that setting it to `false` breaks local WAV files. Seeking with a completion handler before a file is ready is said to end the app: [CB-10535](https://issues.apache.org/jira/browse/CB-10535), from 2016. Seeking items before adding them comes from [WWDC21 session 10142](https://developer.apple.com/videos/play/wwdc2021/10142/), for HLS. The report that `AVQueuePlayer` drops failed items, since measured, is a comment in [a GPL-3.0 app's source](https://github.com/djensenius/audiobookshelf-apple/blob/9dffe7214a2dd150b63cccc7bff0880b9b3031f0/Packages/AudiobookshelfKit/Sources/ABSPlayback/Engine/AudioEngine.swift): **don't copy it**.

### In the playback log
| Line | Means |
|---|---|
| `queue changed episodes=N left-out=N` | JavaScript gave a new queue. `left-out` had been taken since it was made. There is no line if only the order or a place changed |
| `fetching ahead from=stored\|stream at=S` | The next episode's, which it names |
| `failed ahead` | The same. It isn't finished or skipped |
| `ended` | With the episode that ended, even if it was heard of only after a skip. It has finished, and that is stored, unless a line says that it couldn't be. `moved-since=true` means that the listener had moved it by then, and `end` is where it was before that |
| `ended, but already moved elsewhere` | Not finished |
| `past the end, so moved back to=S from=stored\|stream` | The place was at or past this file's end, and it is to play |
| `ended with nothing played, so moved back to=S` | Not finished. The same, but its length wasn't known, or was wrong |
| `not done, as another item is loaded command=…` | JavaScript asked for this before it heard that native code had moved on. Episode commands name the episode. Book commands omit the ID. It should be rare: if not, look at why JavaScript hears so late |
| `asked for the next by=remote\|app` | The listener pressed next |
| `taken from the queue` | One line for each episode, named, with those passed over too |
| `moved on after=end\|skip fetched-ahead=…` | **One for each advance.** It names the new episode, and `t` is where it starts |
| `player moved on by itself, so paused` | Should never appear |
