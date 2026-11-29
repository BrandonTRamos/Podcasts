# Listening changes stored on the phone, and the queue (tickets 09, 10 and 11, 2026-11-29)

The first half is what ticket 09 built, then comes what ticket 11 needs, then what ticket 10 built. **The Swift file store, `Place` and `UpcomingQueue` have unit tests, and `QueuePlayer` is only compiled. No phone has run any of it.**

## How a change gets to the backend
1. `QueuePlayer.storePlace` stores the place (`StoredChanges`), if it has moved since it was last stored, or since the episode was loaded or moved by `adopt`.
2. `takeChanges` in `iphonePlayer.ts` reads what is stored and gives the app each change it hasn't had, with its own time: at launch (before anything else), as the app is hidden or shown, every 60 s, and after a pause, another episode, a stop or a move that JavaScript didn't ask for. It sends no more often while playing, as each save is a write to the backend.
3. The listening store sends it, as it does any other change.
4. Once the backend has answered (`whenSaved`), JavaScript removes it by its ID.

**Why it waits for the backend.** The listening store's save to web storage can fail without a word (proven by a test). Even a save that works may not be on the disk yet: no guarantee was found that WebKit writes it before `setItem` returns. So offline, a change is kept in both places, and the next launch takes it again. Taken twice, it goes in by its own time, so it does no harm. JavaScript never takes the same change twice while its page stays open and connected.

**Native code is the only source of positions on the iPhone.** Don't save one from JavaScript: as it starts again, what it knows can be an hour old, and with the time now, it would win. For the same reason, the app's own record of the place (`keepPlace`) is off there (`Player.keepsPlace`). An old one left by an earlier build is still taken once, with its own time.

**A place saved elsewhere** is compared only after what is stored has been taken, using what the app has then (`resumeFrom`). `knownPlace` is the app's place, and not where the episode was loaded: a chapter opened and paused at once must stay there. `adopt` stores nothing, as a new time on that place could win over a later change. The same goes for a newly loaded episode.

**A read can span the time that JavaScript is stopped.** Its answer then lacks what was stored meanwhile, and can come before or after the page is told that it shows again. So `adopt` does nothing while the page is hidden, and an answer to a read from before the page showed is read again (`readingsOutdated`). Without either, an older place from elsewhere replaced a newer one from here (proven by tests). Do the same for anything else that acts on what was read. JavaScript can also run again while the page is still hidden, so an answer that took over 5 s is read again too (`READING_LATE_MS`). Without that, an old answer gave native code a queue with an older place (proven by a test).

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
- **What ticket 10 left**: native code's events (`finished` and `taken`, `NativeEvent` in `src/native/audio.ts`) each have an ID, a time, an `episodeId` and a `podcastId`. `finished` has its position too. `UpcomingQueue` keeps them in memory, and JavaScript is given them with the state until the backend has what they changed (`eventsHandled`). So an end is no longer lost if the episode is then moved or played again. **If the app ends first, they are lost**: the episodes aren't played, and are still queued. **Store each in `QueuePlayer.happened`**, which is the one place that they all come through, as it happens. Then take them in `takeChanges`, and remove `events` and `eventsHandled`.
- **`setQueue`'s `known` must still name every `taken` event that the queue takes account of**, and native code must still leave out what any other took (`UpcomingQueue.set`). Use the stored changes' IDs: those that this page has given to the app, and that are still stored. If the app has been ended, the stored ones have to go into `UpcomingQueue` before the first queue does.
- `happened` is called in the order that things were found out. If the listener skips just as an episode ends, `finished` can come after `taken`, with an earlier time (`Left`).
- The app opens with the last episode that JavaScript knew of (`lastEpisode`). If the app ends after moving on while locked, that is an earlier one.
- `finished` should hold its position too, so that "played" and the place are one change. Record it only for a real end, from the item in the end notification, and only once. `failedToPlayToEndTime` is not an end. Neither is a skip, a removal or a failure, although each also changes `currentItem`.
- **An item that starts at or past its end ends at once** (measured on macOS), and would be marked played. `EpisodeSource.place` brings a place back for a stored copy only. A stream isn't covered yet. Once its length is known, check the start against it. A suggestion: start 5 s before the end, or at 0 if it is shorter than that.
- The web takes an episode out of the queue **as it starts** (`takenFromQueue`), and any it passes over. `takenFromQueue` takes a time and a `podcastId`. It now works before this device knows that the episode is queued (ticket 10, with a test). Use it, and not `dequeue`, which still does nothing then.
- For a skip to the next one: the old one's position, then the new one leaving the queue, then its start, in that order.
- ADR 1, by design: a "finished" made here loses to **any** later change from another device, even to another field. So does leaving the queue.

## The queue in native code (ticket 10)
**No phone has run this.** `UpcomingQueue.swift` decides the order, and what follows an end, a skip or a failure. `QueuePlayer` does it, and is only compiled.

**Moving on**
- **Apple's player never moves on by itself**: `actionAtItemEnd` stays `.pause`. At the end, native code asks for background time, then stores what happened, then changes the player's file. `startIfAble` starts it once it is ready and in place. Background time is held all through that (`isMovingOn`, then `changed`).
- **Only an end notification for the loaded file makes an episode finished**, and only once. A skip, a failure or a change of `currentItem` doesn't. The end and a skip can come in either order (`Left`).
- **The place of the one left is settled before the player's file changes.** `playerSeconds` isn't a number unless the player's current file is the loaded episode's, and `Place` then keeps what it had. So another episode's position is never taken for it, even if the player does something unexpected.
- **If the player moves on by itself** after all, it is paused, and it counts as a failure of the loaded episode (`currentFileChanged`). Look for `player moved on by itself, so paused`.
- **A queued episode that can't be played shows as failed, and nothing takes its place**, as on the web. It left the queue when its turn came, so next or play is up to the listener. If it fails while being fetched ahead, it stays next, and is loaded again when its turn comes. One difference from the web: if the network is at fault, an episode that followed an end is tried again (`isMovedOnTo`), as nobody may be looking.
- **What stopped the last one leaves the next one paused** (`playsNext`), but for the player's own pause at the end. `interruptions.md` has the rest. A skip is the listener's own play, so it plays even from a pause, as on the web.

**The next file is fetched ahead**, once 2 minutes of listening or less are left, or the length isn't known. Earlier, a redirected address could stop working before its turn. It is moved to its place before the player has it, with no completion handler. Once it is ready, it plays only if it says that it is within 0.5 s of its place. If not, it is moved first. A stored copy that has come or gone since means loading it afresh. Artwork isn't fetched ahead.

**A new queue from JavaScript**
- `giveQueue` is called only at the end of `takeChanges`, once all that is stored has been read and taken. If that can't be read, native code keeps the queue it has, and gets the new one at the next reading that works. The same goes if the command fails. Signing out empties it without waiting.
- **The current file is never touched.** The one fetched ahead is replaced only if another episode is next, or its address has changed. A new place or copy is seen to when its turn comes.
- **What was taken can't come back.** Each queue says which events it takes account of (`known`), and native code leaves out whatever any other event took. An episode that is really queued again comes in a queue that knows it was taken, so it stays. An event is forgotten only once the backend has answered, so a page that iOS loads again hears of it too.
- **A queued episode that was left** starts from where it was left, or from 0 if it had finished, until the next queue says otherwise. The next queue is made after that place has been taken.
- Native code removes an episode that the listener plays (`load` with `play`) before JavaScript's new queue comes.
- **A queue change made on another device while the phone is locked isn't seen until JavaScript next runs.** That is accepted (README). The queue doesn't outlast the app, as iOS won't start it again to play.

**The next button** is on when there is an episode to move on to. One that is only the loaded episode doesn't count, as next would do nothing. (The web's button is on then too.) See `native-audio.md` for what iOS may draw.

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
| `ended` | With the episode that ended, even if it was heard of only after a skip |
| `asked for the next by=remote\|app` | The listener pressed next |
| `taken from the queue` | One line for each episode, named, with those passed over too |
| `moved on after=end\|skip fetched-ahead=…` | **One for each advance.** It names the new episode, and `t` is where it starts |
| `player moved on by itself, so paused` | Should never appear |
