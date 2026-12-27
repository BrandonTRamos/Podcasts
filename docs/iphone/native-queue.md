# The queue in native code (ticket 10)
**This hasn't been tried on a phone, including with it locked.** `UpcomingQueue.swift` decides the order, and `Place.End` whether anything plays after an end. `QueuePlayerTests.swift` exercises the player with stand-ins for the audio session, engines and lock screen.

## Advancing and settling the previous episode

- **Apple's player never moves on by itself**: `actionAtItemEnd` stays `.pause`. At the end, native code asks for background time, then stores what happened, then changes the player's file. `startIfAble` starts it once it is ready and in place. Background time is held all through that (`isMovingOn`, then `changed`).
- **Only an end notification makes an episode finished**, and only once. A skip, a failure, a change of `currentItem` or a start past the end doesn't (see [finished-episodes.md](finished-episodes.md)). The end and a skip can come in either order (`Left`).
- **The place of the one left is settled before the player's file changes.** `playerSeconds` isn't a number unless the player's current file is the loaded episode's, and `Place` then keeps what it had. So another episode's position is never taken for it, even if the player does something unexpected.
- **If the player moves on by itself** after all, it is paused, and it counts as a failure of the loaded episode (`currentFileChanged`). Look for `player moved on by itself, so paused`.
- **A queued episode that can't be played shows as failed, and nothing takes its place**. It left the queue when its turn came, so next or play is up to the listener. If it fails while being fetched ahead, it stays next, and is loaded again when its turn comes. If the network is at fault, an episode that followed an end is tried again (`isMovedOnTo`), as nobody may be looking.
- **What stopped the last one leaves the next one paused** (`Place.End.isToPlayOn`), but for the player's own pause at the end. `interruptions.md` has the rest. A skip is the listener's own play, so it plays even from a pause.

## Prefetch, prepared audio and Undo Skip

**The next file is normally fetched ahead**, once 2 minutes of listening or less are left, or the length isn't known. Earlier, a redirected address could stop working before its turn. It is moved to its place before the player has it, with no completion handler. Once it is ready, it plays only if it says that it is within 0.5 s of its place. If not, it is moved first. A stored copy that has come or gone since means loading it afresh. Artwork isn't fetched ahead. While native code moves on (`isMovingOn`), nothing is fetched or dropped: the next one has already left the queue, so its file would look like one no longer wanted. Until the review, each skip while playing threw that file away.

With prepared access, a streamed successor waits for selection at advancement. Prefetching its enclosure could bypass the authorized recording. A stored successor can still be fetched ahead. A slow lookup or network can leave a gap, especially while locked.

**Undo Skip after a closing break** keeps the completed recording for 15 seconds. Replaying it suspends the successor. When replay ends, the player returns to the successor at its interrupted position without taking another queue entry or writing another completion. With no successor it stops.

## Accepting a queue from JavaScript

- `giveQueue` (`iphoneQueueSync.ts`) is called only at the end of `takeChanges`, once all that is stored has been read and taken. If that can't be read, native code keeps the queue it has, and gets the new one at the next reading that works. The same goes if the command fails. Signing out empties it without waiting.
- **A page that doesn't know what is queued leaves native code's queue alone.** iOS can load the page again, or make a new window, beside native code that has a queue. With no saved copy (`copy:queue`) and no answer from the backend yet, the app's queue has only what was added since, or nothing. So if native code had a queue as the page joined it (`queued` in its state, or no state at all), `giveQueue` waits for `whenQueueKnown`. A queue known to be empty is given. So is one that isn't known once native code has none, or none left, as it can only add to it: offline, with web storage cleared, a downloaded episode can still be queued and plays. **What can't be helped**: an old saved copy counts as knowing, and replaces native code's queue. To do better, a page would have to read native code's queue.
- **The current file is never touched.** The one fetched ahead is replaced only if another episode is next, or its address has changed. A new place or copy is seen to when its turn comes.
- **What was taken can't come back.** Each queue says which stored changes it takes account of (`known`), and native code leaves out whatever any other one took, even in an earlier run. An episode that is really queued again comes in a queue that knows it was taken, so it stays. A change is removed only once the backend has answered, so a page that iOS loads again, or the next launch, has it too.
- **A queued episode that was left** starts from where it was left, or from 0 if it had finished, until the next queue says otherwise. The next queue is made after that place has been taken.
- Native code removes an episode that the listener plays (`load` with `play`) before JavaScript's new queue comes.
- **A command given before JavaScript hears that native code has moved on does nothing** (`ForItem`, in `capacitor-and-swift.md`), **except pause**, which pauses the next one where it starts: the listener wants silence. Before the review, one more skip forward as an episode ended moved the next one, and its place was saved there. Play could give it the stored copy of the one before. The tests hold back native code's reports (`holdReports`). **The cost is that any other press is lost**, and the listener presses again. If the next episode is from a podcast being unsubscribed from, `stop` leaves it playing: see "Known and left" in [finished-episodes.md](finished-episodes.md).
- **A queue change made on another device while the phone is locked isn't seen until JavaScript next runs.** That is accepted (README). The queue doesn't outlast the app, as iOS won't start it again to play.

**The next button** is on when there is an episode to move on to. One that is only the loaded episode doesn't count, as next would do nothing. (The web app's was on then too.) See [lock-screen.md](lock-screen.md) for what iOS may draw.

## Measured on a macOS runner, not a phone (2026-11-29)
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

## Not known until a phone shows it
- **Whether it moves on every time while locked, and how long the gap is.** Compare `ended`, `moved on` and `playing` in the log. `background time ran out` or `background time refused` between them says that iOS cut it short.
- Whether an early seek gives the right **sound** in a real remote MP3. Compare what is heard with the position shown.
- Whether the file is fetched ahead while locked. `fetched-ahead=true` in `moved on` says only that the player took it.
- Whether a failing current file makes the player go on to the next with `.pause`.
- What iOS draws for next.

Found before ticket 10 and not used: zero tolerance [can take longer](https://developer.apple.com/documentation/avfoundation/avplayeritem/seek(to:tolerancebefore:toleranceafter:completionhandler:)). [Precise timing](https://developer.apple.com/documentation/avfoundation/avurlassetpreferprecisedurationandtimingkey) can load more of the file first, so leave that key out for streams. [One developer reports](https://github.com/djensenius/audiobookshelf-apple/pull/140) that setting it to `false` breaks local WAV files. Seeking with a completion handler before a file is ready is said to end the app: [CB-10535](https://issues.apache.org/jira/browse/CB-10535), from 2016. Seeking items before adding them comes from [WWDC21 session 10142](https://developer.apple.com/videos/play/wwdc2021/10142/), for HLS. The report that `AVQueuePlayer` drops failed items, since measured, is a comment in [a GPL-3.0 app's source](https://github.com/djensenius/audiobookshelf-apple/blob/9dffe7214a2dd150b63cccc7bff0880b9b3031f0/Packages/AudiobookshelfKit/Sources/ABSPlayback/Engine/AudioEngine.swift): **don't copy it**.

## In the playback log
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
| `moved on after=end\|skip\|replay fetched-ahead=…` | **One for each advance.** It names the new episode, and `t` is where it starts. `after=replay` marks the return from Undo Skip |
| `player moved on by itself, so paused` | Should never appear |
