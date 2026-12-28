# Listening changes stored on the phone, and the queue (tickets 09, 10 and 11, 2026-11-29)

The original sections cover episode changes and the queue. The Swift file store, `Place`, `EpisodeSource`, `UpcomingQueue` and `QueuePlayer` have unit tests. Build 8.1 ran on a phone, but the owner accepted those changes without a phone check.

These once were sections here, and each now has a file of its own:

- [finished-episodes.md](finished-episodes.md): what is stored as an episode starts and ends, which ends count, starts past a file's end, and "Known and left".
- [native-queue.md](native-queue.md): how the queue moves on, why Apple's player doesn't by itself, what a macOS runner measured, and its lines in the playback log.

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
1. `StoredPlace.store` stores the place (`StoredChanges`), if it has moved since it was last stored, or since the episode was loaded or moved by `adopt`. `hasFinished` and `wasTaken` store each end, and each episode taken from the queue, as it happens. `QueuePlayer` says when, besides every 5 s, and `takePlaceChange` there says whether the place may be stored.
2. `takeChanges` in `iphoneStoredChanges.ts` reads what is stored and gives the app each change it hasn't had, with its own time: at launch (before anything else), as the app is hidden or shown, every 60 s during playback or retries, and after a pause, another episode, a stop or a move that JavaScript didn't ask for. It also does so at once whenever `finishedOrTaken` in native code's state changes: something has finished or been taken from the queue. It sends no more often while playing, as each save is a write to the backend.
3. The listening store sends it, as it does any other change.
4. Once the backend has answered (`whenSaved`), JavaScript removes it by its ID.

**When the player is quiet.** During episode playback the five-second checkpoint timer also records run history every other tick. Books keep their separate minute checkpoints and a ten-second history timer. A paused episode move can arm a single final save. The page checks for a trailing checkpoint after playback, a paused seek or Undo Skip. A failed read, pending work or failed queue handoff keeps retries active. Synced book and sequence records alone require no polling.

**Reading a library.** [State observations](../../src/stateObservations.ts) share create, update and delete subscriptions inside one library. Watchers started together list up to 50 podcasts per group, 1,000 rows per page. Each podcast gets its own complete offline copy after the final page. A live change or deletion at the same time as a listed row takes priority. A tab change can reuse the previous watches for 250 ms. Refresh and leaving the library release unused watches immediately. Refresh closes every watch before reopening the shared connection, including In Progress. Queue and In Progress share in-flight metadata requests, grouped by up to 20 episode IDs. In Progress also retries after session renewal and retains no disk copy of its list.

**Why it waits for the backend.** The listening store's save to web storage can fail without a word (proven by a test). Even a save that works may not be on the disk yet: no guarantee was found that WebKit writes it before `setItem` returns. So offline, a change is kept in both places, and the next launch takes it again. Taken twice, it goes in by its own time, so it does no harm. JavaScript never takes the same change twice while its page stays open and connected.

### Positions, clocks and concurrent reads

**Native code is the only source of positions on the iPhone.** Don't save one from JavaScript: as it starts again, what it knows can be an hour old, and with the time now, it would win. For the same reason, JavaScript keeps no record of the place of its own.

**A place saved elsewhere** is compared only after what is stored has been taken, using what the app has then (`resumeFrom`). `knownPlace` is the app's place, and not where the episode was loaded: a chapter opened and paused at once must stay there. `adopt` stores nothing, as a new time on that place could win over a later change. The same goes for a newly loaded episode.

**A read can span the time that JavaScript is stopped.** Its answer then lacks what was stored meanwhile, and can come before or after the page is told that it shows again. So `adopt` does nothing while the page is hidden, and an answer to a read from before the page showed is read again (`readingsOutdated`). Without either, an older place from elsewhere replaced a newer one from here (proven by tests). Do the same for anything else that acts on what was read. JavaScript can also run again while the page is still hidden, so an answer that took over 5 s is read again too (`READING_LATE_MS`). Without that, an old answer gave native code a queue with an older place (proven by a test).

**`ListeningStore.update`** orders a change that is given a time among those still waiting. It drops one only if a later one sets all its fields. A change already being sent can't be reordered. So if JavaScript sends a change to another field first, an earlier native one loses to it, as ADR 1 says. This can happen while the app is open and playing, when up to 60 s of places may not have been taken. The next place, at most 5 s later, wins. If the app ends before then, up to about 65 s can be lost. What has finished or been taken is taken at once instead (see [finished-episodes.md](finished-episodes.md)).

**A change's time** is when the player was last seen to get to the place (`Place.takeChange`), and not when the app hears that it stopped. iOS could stop the audio and suspend the app before the app hears of it, so it might hear only hours later. If the player still said that it was playing then, and at a slightly different place, the time would be wrong. Only a phone could show whether it does. JavaScript is given whole milliseconds and writes the time with `toISOString()`, the one form used. If the backend compares them as text, `…:00Z` would come after `…:00.500Z`.

### Signing out and binding accounts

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

### File compatibility and ordering

**Lines already on a phone must stay readable. Add to the format, and don't change it.**
- **A new kind has the first five fields**, then `owner` and its own fields. Earlier records without `owner` must stay readable. `podcastId` is needed because `update` needs it, and the library may not have loaded. Store no titles or addresses.
- A line without those five fields is taken as cut short. It is left out the next time that the file is written afresh.
- A kind or field that this version doesn't know is kept as it is, and JavaScript leaves it there. So an older build from TestFlight can't lose what a newer one stored.
- **A position replaces the preceding position for the same episode when only independent sequence or selection records intervene.** Pending book changes remain separate until acknowledged. Other kinds between two positions keep both.
- **Within an episode, `at` never goes down.** A change that would be earlier than one already stored gets that one's time (`StoredChanges.add`). This covers everything read or stored in this run, even what has been removed since. An equal time is accepted by the backend.
- IDs are random, and not a count, so a removal can't take out a change made after the file was written afresh.

**To add a kind**: in Swift, add its fields to `Change` as optionals, and a method like `addTaken`. In TypeScript, add it to `StoredChange`, and pass it on in `give`, where unknown kinds are left. Each change goes in by its own time, so they stay in order. Add it to the fake. To keep two or more together or not at all, put them in **one line**, as one kind. Separate lines can be cut between.

### Journal recovery and possible loss

**What happens when it goes wrong** (each has a unit test, but for a failure to write the file afresh):
- A file that can't be read is not an empty one. New changes wait in memory, and go after the old ones once it can be read. Until then, `read` fails, and JavaScript takes up no place from elsewhere.
- A change that can't be written waits in memory for the next try, which is at the next change or read. It is lost if the app ends first.
- A removal that fails is tried again at the next change or read. Until it works, the next launch can take that change again.
- Past 64 KB, and if at least half of it is places since replaced, the file is written afresh: a new file is synced, then renamed over the old one. After that, the old handle must not be used.
- Native code says so in the playback log, in a line that starts `native listening change`. Failures are written once, and not again until a write has worked. JavaScript's own lines say `stored changes not …`. Neither can hold an address.

**How much can be lost.** If iOS ends the app or it is swiped away, about 5 s, as each change is synced before anything else happens. **If the power is cut suddenly, nothing exact is promised.** [Apple documents `synchronize()` as writing to permanent storage](https://developer.apple.com/documentation/foundation/filehandle/synchronize()), but calls even `F_FULLFSYNC` [best effort](https://developer.apple.com/documentation/xcode/reducing-disk-writes). At a write every 5 s, an hour is about 720 synced writes of at least 4 KB each, so 3 MB or more (worked out, not measured). Apple's page advises against needless syncs and rewriting whole files, which is why changes are added to the end. If iOS ever reports too many writes, sync positions less often, but still sync every other kind at once.

