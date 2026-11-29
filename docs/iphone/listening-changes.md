# Listening changes stored on the phone, and the queue (tickets 09, 10 and 11, 2026-11-29)

The first half is what ticket 09 built. **The Swift file store and `Place` have unit tests, and `QueuePlayer` is only compiled. No phone has run any of it.** The second half is research for tickets 10 and 11.

## How a change gets to the backend
1. `QueuePlayer.storePlace` stores the place (`StoredChanges`), if it has moved since it was last stored, or since the episode was loaded or moved by `adopt`.
2. `takeChanges` in `iphonePlayer.ts` reads what is stored and gives the app each change it hasn't had, with its own time: at launch (before anything else), as the app is hidden or shown, every 60 s, and after a pause, another episode, a stop or a move that JavaScript didn't ask for. It sends no more often while playing, as each save is a write to the backend.
3. The listening store sends it, as it does any other change.
4. Once the backend has answered (`whenSaved`), JavaScript removes it by its ID.

**Why it waits for the backend.** The listening store's save to web storage can fail without a word (proven by a test). Even a save that works may not be on the disk yet: no guarantee was found that WebKit writes it before `setItem` returns. So offline, a change is kept in both places, and the next launch takes it again. Taken twice, it goes in by its own time, so it does no harm. JavaScript never takes the same change twice while its page stays open and connected.

**Native code is the only source of positions on the iPhone.** Don't save one from JavaScript: as it starts again, what it knows can be an hour old, and with the time now, it would win. For the same reason, the app's own record of the place (`keepPlace`) is off there (`Player.keepsPlace`). An old one left by an earlier build is still taken once, with its own time.

**A place saved elsewhere** is compared only after what is stored has been taken, using what the app has then (`resumeFrom`). `knownPlace` is the app's place, and not where the episode was loaded: a chapter opened and paused at once must stay there. `adopt` stores nothing, as a new time on that place could win over a later change. The same goes for a newly loaded episode.

**A read can span the time that JavaScript is stopped.** Its answer then lacks what was stored meanwhile, and can come before or after the page is told that it shows again. So `adopt` does nothing while the page is hidden, and an answer to a read from before the page showed is read again (`readingsOutdated`). Without either, an older place from elsewhere replaced a newer one from here (proven by tests). Do the same for anything else that acts on what was read.

**`ListeningStore.update`** orders a change that is given a time among those still waiting. It drops one only if a later one sets all its fields. A change already being sent can't be reordered. So if JavaScript sends a change to another field first, an earlier native one loses to it, as ADR 1 says. This can happen while the app is open and playing, when up to 60 s of places may not have been taken. The next place, at most 5 s later, wins. If the app ends before then, up to about 65 s can be lost. **Ticket 11 must not let that happen to `finished`**: take the changes before JavaScript makes one to that episode, or as soon as it ends.

**A change's time** is when the player was last seen to get to the place (`Place.takeChange`), and not when the app hears that it stopped. iOS could stop the audio and suspend the app before the app hears of it, so it might hear only hours later. If the player still said that it was playing then, and at a slightly different place, the time would be wrong. Only a phone could show whether it does. JavaScript is given whole milliseconds and writes the time with `toISOString()`, the one form used. If the backend compares them as text, `…:00Z` would come after `…:00.500Z`.

**Signing out** stops native audio, then forgets every stored change. **Unsubscribing** forgets the podcast's. `stop` stores the place, so **call `forgetChanges` after it**. An answer already on its way from before either is thrown away and read again. If the app ends after signing out but before they are forgotten, or they can't be, they go to the next sign-in. There is only one account, so that does no harm. A session that has expired is not a sign-out, and keeps everything. If unsubscribing fails, up to 60 s of the place in that podcast is lost.

## The file
`Application Support/listening-changes.jsonl`, with `.completeUntilFirstUserAuthentication`, kept out of backups. One change a line, oldest first:

    {"id":"<UUID>","at":<ms since 1970>,"kind":"position","episodeId":"…","podcastId":"…","position":<seconds>}

Keys come in any order. Blank lines are normal: each write starts a new line, which ends one that was cut short.

**Lines already on a phone must stay readable. Add to the format, and don't change it.**
- **A new kind has the first five fields**, then its own. `podcastId` is needed because `update` needs it, and the library may not have loaded. Store no titles or addresses.
- A line without those five fields is taken as cut short. It is left out the next time that the file is written afresh.
- A kind or field that this version doesn't know is kept as it is, and JavaScript leaves it there. So an older build from TestFlight can't lose what a newer one stored.
- **Only a position directly after another for the same episode replaces it.** Nothing else is ever replaced, reordered or dropped for its age or the file's size. Any other kind between two positions keeps both.
- IDs are random, and not a count, so a removal can't take out a change made after the file was written afresh.

**To add a kind**: in Swift, add its fields to `Change` as optionals, and a method like `addPosition`. In TypeScript, add it to `StoredChange`. In `takeChanges`, pass it on where others are skipped, and wait for `whenSaved` in the same way. Each change goes in by its own time, so they stay in order. Add it to the fake. To keep two or more together or not at all, put them in **one line**, as one kind. Separate lines can be cut between.

**What happens when it goes wrong** (each has a unit test, but for a failure to write the file afresh):
- A file that can't be read is not an empty one. New changes wait in memory, and go after the old ones once it can be read. Until then, `read` fails, and JavaScript takes up no place from elsewhere.
- A change that can't be written waits in memory for the next try, which is at the next change or read. It is lost if the app ends first.
- A removal that fails is tried again at the next change or read. Until it works, the next launch can take that change again.
- Past 64 KB, and if at least half of it is places since replaced, the file is written afresh: a new file is synced, then renamed over the old one. After that, the old handle must not be used.
- Native code says so in the playback log, in a line that starts `native listening change`. Failures are written once, and not again until a write has worked. JavaScript's own lines say `stored changes not …`. Neither can hold an address.

**How much can be lost.** If iOS ends the app or it is swiped away, about 5 s, as each change is synced before anything else happens. **If the power is cut suddenly, nothing exact is promised.** [Apple documents `synchronize()` as writing to permanent storage](https://developer.apple.com/documentation/foundation/filehandle/synchronize()), but calls even `F_FULLFSYNC` [best effort](https://developer.apple.com/documentation/xcode/reducing-disk-writes). At a write every 5 s, an hour is about 720 synced writes of at least 4 KB each, so 3 MB or more (worked out, not measured). Apple's page advises against needless syncs and rewriting whole files, which is why changes are added to the end. If iOS ever reports too many writes, sync positions less often, but still sync every other kind at once.

## For ticket 11: finished, started and passed over
- Replace `endedAt` and `endHandled`: for now, JavaScript marks the episode played, with the time that it ended. **If the app ends before JavaScript deals with the end, nothing says that it was played.** It opens at the last place stored, about 5 s from its end.
- `finished` should hold its position too, so that "played" and the place are one change. Record it only for a real end, from the item in the end notification, and only once. `failedToPlayToEndTime` is not an end. Neither is a skip, a removal or a failure, although each also changes `currentItem`.
- An item that starts at or past its end may end at once, and would be marked played. A stream and its stored copy can differ by 28 s. Once the length is known, check the start against it. A suggestion: start 5 s before the end, or at 0 if it is shorter than that.
- The web takes an episode out of the queue **as it starts** (`takenFromQueue`), and any it passes over. Both `takenFromQueue` and `dequeue` now take a time. **But `dequeue` does nothing if this device doesn't know that the episode is queued.** At launch, the queue may not have arrived yet, so a change taken then would be lost, and then removed from the phone. Make it use the stored `podcastId` instead.
- For a skip to the next one: the old one's position, then the new one leaving the queue, then its start, in that order.
- ADR 1, by design: a "finished" made here loses to **any** later change from another device, even to another field. So does leaving the queue.

## For ticket 10: the queue in native code
**None of this has been run.** "Documented" means in Apple's pages, "reported" is someone else's account, and the rest is a suggestion.

**Moving on**
- In the iOS 27 simulator, `currentItem` was still the old item at the end notification, and changed just after. Apple documents no order, and item notifications [can come on any thread](https://developer.apple.com/documentation/avfoundation/avplayeritem/didplaytoendtimenotification). So handle the end and the change of item in either order, each only once. Give each entry a token, and keep it until both have been handled. Don't hold back a change while waiting for the other: the app could be ended in between.
- **`load` replaces everything** (`removeAllItems`), and `player.actionAtItemEnd` is `.pause`. Moving on needs `.advance`.
- **Store the old episode's place before its `Loaded` is replaced**, as `load` does. `storePlace` reads the player's own position, which may already be the new item's by the time that the app is told of the change. For an advance, don't read it. Use what `Place` already has.
- Reported: `AVQueuePlayer` **drops a failed item without saying so** and moves on ([a comment in this app's source](https://github.com/djensenius/audiobookshelf-apple/blob/9dffe7214a2dd150b63cccc7bff0880b9b3031f0/Packages/AudiobookshelfKit/Sources/ABSPlayback/Engine/AudioEngine.swift), GPL-3.0: **don't copy it**). Watch the status of every item, including the one loaded ahead. A failed one stays unplayed and goes in the log. Then load the one after it. Offline, every item fails, so try each once and then pause. Whether a failed one leaves TinCan's queue is for the ticket to decide: check what the web does.
- `defaultRate` should carry the speed over. Check it after each change of item. Don't set a rate on a paused player, as that starts it.

**Starting a queued episode part way**
- Apple's [WWDC21 session 10142](https://developer.apple.com/videos/play/wwdc2021/10142/) seeks an item **before** adding it to the queue player, for HLS. That isn't proof for a remote MP3 on a locked phone, **which is the biggest unknown here**.
- Before the item is ready, seek **with no completion handler and no `await`**. A 2016 crash log says that it ends the app: [CB-10535](https://issues.apache.org/jira/browse/CB-10535). Whether iOS 27 does is unknown. Seeking the player instead moves the current item.
- Once it is ready, check its place. If that is wrong, seek again and check `finished`. Don't store a place until it is settled.
- Zero tolerance [can take longer](https://developer.apple.com/documentation/avfoundation/avplayeritem/seek(to:tolerancebefore:toleranceafter:completionhandler:)). Try about 0.5 s if so. [Precise timing](https://developer.apple.com/documentation/avfoundation/avurlassetpreferprecisedurationandtimingkey) can load more of the file first, so leave that key out for streams. [One developer reports](https://github.com/djensenius/audiobookshelf-apple/pull/140) that setting it to `false` breaks local WAV files.
- A seek doesn't load audio from there. The spike loaded its item ahead from 0 on a good connection, about 10 s early. Hold background time across the change of item, and not just until the old one ends.
- The fallback is to load the next item when the current one ends, with background time asked for at once. It depends on iOS not suspending the app, so it is worse for "every time".

**Changing the queue while one plays**
- Give `AVQueuePlayer` the current item and the next one only. Keep the whole list in native code, in something that can be unit tested.
- Leave the current item alone. `removeAllItems()` stops it, and [removing it moves on](https://developer.apple.com/documentation/avfoundation/avqueueplayer/remove(_:)) (documented). Prepare the new next item, then swap it in after the current one, with no wait in between. Use a new `AVPlayerItem` each time, as one [can't be in two players or queued twice](https://developer.apple.com/documentation/avfoundation/avqueueplayer/caninsert(_:after:)). When only the start place changes near the end of the current one, keep the item already loaded.
- The end can come during a change. Afterwards, compare `items()` and `currentItem` with the tokens, and treat what the player did as what happened.
- **A late list from JavaScript must not put back what native code has taken.** Number each list, and say which stored changes it includes. An episode that the owner really queues again is a new entry, so don't just block its ID.
- Give native code a list only after its stored changes have been taken, or an old queue could play an episode again. Nothing holds `setUpcoming` back today.
- Nothing needs the queue to outlast the app: iOS won't start it again to play. The stored changes do need to.

**On the phone**: move on three times while locked, at least once **to a place well into a remote episode**. Use episodes left near their ends, so that it fits in about two minutes. Compare what is heard with the position shown.
