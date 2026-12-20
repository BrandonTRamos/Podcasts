# Downloads on the iPhone (tickets 13 and 14, 2026-11-29)

**Nothing here has been tried on a phone.** Tickets 13 and 14 are `done` because the owner accepted them untried. "Read" means read that day by ticket 13 (or 14, where it says so), on Apple's pages or in a plugin's released code. "Research" was found before the ticket and not checked again. "Inferred" is reasoning.

## Our own Swift, not a plugin
The spec had said to start with an npm plugin. **Neither of the two free ones with background downloads does what tickets 13 and 14 ask, and their code shows it**, so a phone check of one would have shown nothing new. The search may have missed others.

| | What rules it out |
|---|---|
| [@capgo/capacitor-downloader 8.12.0](https://unpkg.com/@capgo/capacitor-downloader@8.12.0/ios/Sources/CapacitorDownloaderPlugin/CapacitorDownloaderPlugin.swift) | Read: it never uses iOS's resume data, so a download that iOS gives up on starts from nothing. If one finishes before the plugin loads, its file is copied to `tmp` and remembered [only in memory](https://unpkg.com/@capgo/capacitor-downloader@8.12.0/ios/Sources/CapacitorDownloaderPlugin/DownloadBackgroundSessionManager.swift), and the next launch deletes what it finds there: **a finished download can be lost**. It doesn't leave the audio out of backups. Research: it has no list of downloads, and can't remove a finished one |
| [capacitor-background-transfer 0.2.0](https://unpkg.com/capacitor-background-transfer@0.2.0/ios/Sources/BackgroundTransferPlugin/TransferManager.swift) | Read: **it refuses any file that comes from another origin than the address asked for** (`redirectedElsewhere`). Podcast addresses usually redirect. Research: its repository was four weeks old |
| [@capacitor/file-transfer 2.0.7](https://www.npmjs.com/package/@capacitor/file-transfer), and `@capacitor/filesystem`'s `downloadFile` | Research: they use an ordinary session, which stops when the app is suspended |
| @capawesome-team/capacitor-file-transfer | Research: it needs a paid licence, which the spec rules out, and its code can't be read |

Either of the first two would also need npm in both macOS jobs, the signing one among them, with someone else's Swift in the signed app, and Swift of our own for the rest. Our own needs none of that: **the workflows and the list of packages haven't changed.**

## How it fits together
- **iOS fetches the files**, in one background session (`Downloader.swift`). It is made in `didFinishLaunching`, always with the same identifier and settings. It isn't made by the plugin or a scene, as iOS may launch the app in the background only to report on a download. Whether a scene then connects isn't known. **Don't change the identifier**: downloads in progress would be lost.
- **`DownloadStore.swift` decides everything that can be decided without iOS**, and its tests run on macOS. `DownloadRecords.swift` keeps the records and recovers damaged ones. `DownloadAnswer.swift` decides if what a host sent is the episode, `ReportWait.swift` when iOS has had its time to report, and `WaitingEvents.swift` when to call iOS's handler.
- **One serial queue** has all of it, and iOS's reports come on it too. So no two things happen at once, and a file is moved before iOS deletes it. The main queue waits for this one to look up a stored copy, **so nothing on this one may wait for the main queue**.
- **JavaScript** (`src/iphoneDownloads.ts`) shows what native code reports, and starts what it is asked to. It passes over a state with a lower `version`. Native code sends none in the background, so JavaScript reads the state on each return. `Downloader` checks that on the main thread as it sends (`isAway`). Each binding to a listener gets a fresh ID. Reads, starts, removals and events carry that ID. Native code rejects stale requests and JavaScript drops stale replies, including ones that arrive before the new listener’s first read.
- **The player**: `load` and `play` each say where the stored copy is (`localCopy`), as a hint. Swift resolves files only through the active download store, even when the page supplies a path. So the lock screen's play uses a new copy too. At launch, the player waits for the first answer from native code, right or wrong, before it loads an episode. Otherwise it would load the last one from its stream.
- **Which file is played** (`EpisodeSource.swift`): the copy, from when a paused episode is next played, or when a playing stream runs out of audio or has to be loaded again. A stream that is playing on is left alone. A copy that never becomes ready to play is passed over for the stream until the episode is next loaded.
- **The place** is kept as it is, in seconds. If it is at or past a shorter copy's end, the episode goes back to 5 s before that end **once it is played**, as it would otherwise end at once. Since ticket 11, streams do the same, and a file that ends at once with nothing played isn't finished: see "A place at or past the file's end" in [finished-episodes.md](finished-episodes.md). Until then it isn't moved: that would be a listening change that nobody made. It may not be the same moment in the episode (28 s apart in the spike).

## What is kept on the phone
Each listener has a random directory under `Application Support/ListenerDownloads/`. The index for the authenticated subject holds its UUID. This storage is outside the Files app and survives cache eviction. A task description prefixes the attempt and episode with the directory UUID. iOS can deliver a file before the app knows who is signed in. Only the transfer’s existing directory receives it. No page or player has access until `prepareAccount` binds the listener.

Before [verified adoption](../library-migration.md), untagged transfers can still finish in the original `Application Support/Downloads/` folder. On the serial download queue the app links missing copies into the original listener’s directory, keeps existing private downloads, saves the merged index and records the directory UUID before retiring old copies. Untagged tasks follow that UUID across launches. After cleanup they cannot recreate the directory or attach to a new login.

| File | What it is |
|---|---|
| `downloads.json` | A record for each download: the episode as JavaScript gave it, and the address, state and try (`attempt`). It is written before a task is started |
| `<name>.record` | A copy of that download's record alone, from when its state last changed. `downloads.json` is recovered from these. At each launch, any that is missing or different is written again |
| `downloads-damaged-<UUID>.json` | A damaged `downloads.json`, set aside. It is empty if the file had gone. **While one is here, no file is deleted for having no record.** Nothing deletes these |
| `<name>.mp3`, `.m4a`, … | The audio. The player goes by the ending, so it comes from the host's type, then the address, then `.mp3`. `<name>` is random and stays the same for all of a download's tries. The record has the file's name and **never its path**, as the app's folder moves with updates |
| `<attempt>.mp3`, … | A download that finished while the records couldn't be read. The check gives it its download's `<name>` once they can be |
| `<name>.resume` | What iOS gave to go on from. It can be used once, so it is deleted when the next task starts. It holds the address |
| `<name>.artwork` | The show's picture, at most 1024 pixels a side, for the lock screen with no network. It is found by its address, so one download's picture also serves the show's other episodes |

- The folder and each file are left out of backups, and can be read while locked **once the phone has been unlocked since it started**. Both are set again each time a file is made, moved or replaced, as [that can undo them](https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup) (read). Apple calls leaving something out of backups guidance and not a guarantee. If it can't be set, the log says `download file not protected`.
- `<name>` and `<attempt>` are UUIDs. Individual removals delete only files named `<UUID>.<ending>`. Account cleanup removes the whole private directory.
- **The records must stay readable by later versions.** A new field has to be optional. An older build can't make out a record with a new state or reason. From ticket 14 on, it keeps that record and its files as they are, but doesn't show the download. **Ticket 13's build treats the whole file as unreadable.**
- The picture's address comes from the library as last seen (`copiedPodcasts`). The picture is fetched as the download starts. If that fails, it is tried again when JavaScript next reads the downloads, such as on return. If the phone is locked at once and next opened offline, there is none. The audio never depends on it.

## What deletes a file
Individual downloads need readable records. Sign-out uses the listener’s index, so even damaged records and partial files are removed.

| When | What is deleted |
|---|---|
| **The listener cancels, deletes or dismisses a download, or unsubscribes from its podcast** | All of that download's files, its audio last |
| A removal that the app ended in the middle of, at the next launch | The same |
| **Download again**, for one that is lost | What is left of its audio, if it is there but not whole. The app can't play that |
| A whole file arrives | Any file where it goes, and the download's `.resume` |
| A download is started, fails, or is interrupted with nothing to go on from | Its `.resume` |
| **The check at launch**, for a file with no record | That file, but only if no record can be missing |

**Removing** first marks the record (`isRemoved`), then deletes the files, then the record. So if the app ends part way, the next launch finishes it, and doesn't resume a download that was cancelled. If a file can't be deleted, the mark is taken off, and the download is kept and still shown. If even that can't be written, the next launch finishes the removal. **If the mark can't be written, the files are deleted all the same**: the phone may be full, and removing is the way out of that. If the app also ends before the record has gone, the download shows as lost or is resumed, and can be removed again.

Cancelling needs no mark that outlasts this. iOS's task can still finish, or report, but nothing is taken for a download with no record. iOS deletes its own part of the file, and no page says when. `cancel()` [can lose to a finish](https://developer.apple.com/documentation/foundation/urlsessiontask/cancel()) (read by ticket 14: a task may still send messages before it is cancelled).

**The check at launch** (`DownloadStore.check`) runs when the listener binds. The serial queue also handles any earlier background reports. If the records can't be read then, as before the phone is first unlocked, it runs as soon as they can, and before anything is started or removed. **A whole file that arrives meanwhile is kept** under its `<attempt>`. It is all done on the one queue, so nothing finishes while it runs. A file that iOS is still fetching isn't in this folder, and the one it becomes starts with its download's `<name>`, which has a record. In order:
1. A file kept under its `<attempt>` is moved to its download's `<name>`, if the download still waits for it.
2. Audio with no record, but with a `<name>.record` beside it, is taken up again. Removing it would have deleted both. If its episode has another download, it is left alone until that one is stored, and only then counts as having no record. It also does if that copy is marked as removed, or if there are records that can't be made out (then step 5 deletes nothing).
3. Marked removals are finished.
4. **Audio that was stored but never recorded is taken up**: there is audio under the name of a download that is only `downloading` or `interrupted`. Audio is given its name only once it is known to be whole.
5. Files with no record are deleted, unless one may be missing. Then they are left alone, and the log says so at each launch. The app doesn't show them.

**Lost**: the record says `downloaded`, but the file has gone or is another size. It is looked at each time that the state is given, or the player looks for a copy. If the size can't be told, the file counts as whole. It is never resumed by itself.

## If the records are damaged
- **They can't be read** (as before the phone is first unlocked): everything waits, and nothing is changed.
- **They can be read but make no sense, or `downloads.json` has gone while other files are there**: it is copied aside, and every download with a readable `<name>.record` is recovered, in no particular order. Each is as it was when its state last changed, so a running task is still known. If `downloads.json` can't be set aside, or one of the copies can't be read, nothing is changed. A copy that makes no sense is left as it is.
- **A record in it can't be made out**, as after going back to an older build: it is kept as it is, and no file is deleted for having no record. If its state was new, its download shows again in the newer build.
- Audio whose record and copy are **both** damaged stays on the phone, but nothing says which episode it is. **The app can't show or free it.** Only the log tells of it.
- Copies are first made when ticket 14's build first reads the records. Ones damaged before then can't be recovered, but the audio is kept.

## What iOS does
Read, unless it says otherwise:
- A [background session](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/background(withidentifier:)) carries on if iOS suspends or ends the app. **Closing the app from the app switcher cancels all of its downloads**, and iOS won't launch the app for them until the owner opens it.
- It [waits for the network, and follows redirects without asking](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background). That includes redirects to other hosts. App Transport Security should still refuse one to `http://` (inferred).
- [It resumes by itself](https://developer.apple.com/documentation/foundation/pausing-and-resuming-downloads) after a dropped connection. After a [timeout](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/timeoutintervalforrequest) it tries again, for up to 7 days.
- **A download started in the background [is put off](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/isdiscretionary)** to when it suits iOS, and the wait grows each time the app is woken. So only an open app starts or resumes one, and only JavaScript decides to. No finish time is promised even then.
- To resume, [the file mustn't have changed](https://developer.apple.com/documentation/foundation/urlsessiondownloadtask/cancel(byproducingresumedata:)). The host has to send an `ETag` or `Last-Modified`, and parts of a file. iOS must still have its temporary file. **So keeping what was fetched can't be promised for every host**, least of all one that puts adverts in each copy. The `from` on `download resumed` says where it really went on from, which [can be 0](https://developer.apple.com/documentation/foundation/urlsessiondownloaddelegate/urlsession(_:downloadtask:didresumeatoffset:expectedtotalbytes:)).
- **[`didCompleteWithError`](https://developer.apple.com/documentation/foundation/urlsessiontaskdelegate/urlsession(_:task:didcompletewitherror:)) says nothing of the host's answer**, and a "not found" page is stored as a file. So the status, type and size are checked. A 206 is a whole file too, if it was resumed: its size is in `Content-Range` (inferred).
- iOS's handler is called once all it reports has been dealt with, as [its page](https://developer.apple.com/documentation/foundation/urlsessiondelegate/urlsessiondidfinishevents(forbackgroundurlsession:)) says. One sentence in Apple's guide suggests that the file comes after that. The session is made before iOS gives the handler, so either can come first.
- **Nothing says that all reports have come**, and an ordinary launch may not get `urlSessionDidFinishEvents`. A download with no task may be about to be reported as finished, so it gets 5 s (`ReportWait`) before it counts as cut off. **If the app was suspended meanwhile, it gets another 5 s**, as iOS doesn't report then. If its whole file still comes after that, it is taken, and any new try is cancelled. An earlier try's failure is passed over.

## When iOS gives up on a download
Without resume data, it starts again from nothing.
- **Interrupted**: there is resume data, iOS cancelled it, the network was at fault, or the file was cut short. If the app is open and online, it is resumed at once, but only if iOS kept more of it than on any earlier failure. That stops a file that always fails at the same place from being fetched over and over. Otherwise, it is resumed when the app is opened or comes back, when the network returns, or with Resume. **The first three wait until iOS has had its time to report** (`settled` in the state), also on those with no task. So one that has in fact finished isn't fetched again, and what iOS gives to go on from isn't passed over. After a launch, that is at least 5 s. It is then resumed even if nothing was kept, but only once each time that the app is opened. That is how one cut off by a force-quit goes on.
- **What iOS kept is no use** (`startsAgain`): a download that was going on from it ends with an error that isn't the network's, a cancellation or a full phone, and with nothing new to go on from. Or the host says that there is no such part of the file, or the file comes up short. It starts again by itself at once, from nothing. If that fails, it has failed. Which error iOS really gives isn't known.
- One that is being removed is never resumed. Until ticket 14, cancelling could start it again, if iOS gave up on it or the network returned at that moment.
- **Failed**: the host sent something else, there is no room, or another error. It is then up to the owner. The reason is kept through relaunches.

## In the playback log
Each names its episode, and none has an address, host or path.

| Line | Details |
|---|---|
| `download started` | `resuming` says if it has resume data |
| `download resumed` | `from` is the byte that iOS went on from. iOS's own resuming after a dropped connection may have no line at all |
| `download finished` | `bytes`, and the host's `status` |
| `download interrupted` | `kept` is how many bytes can be gone on from. Also the error, or `why=no-task`. `cancelled` is [iOS's reason](https://developer.apple.com/documentation/foundation/urlerror/backgroundtaskcancelledreason-swift.enum): 0 is that the app was closed from the app switcher, 1 that Background App Refresh is off, and 2 that the phone was short of something (research) |
| `download failed` | `reason`, with the error or the `status` |
| `download removed` | `was` says what it was: `downloading` and `interrupted` mean that it was cancelled. `bytes` is what its files here took up, **not iOS's part of one that was arriving**. `at=launch` means that the app had ended part way. There is one for each episode of a podcast unsubscribed from |
| `download not removed` | The error. JavaScript has a line too |
| `download finished, but the records can't be read yet` | Its file is kept. Look for `download finished at=launch` later |
| `download lost` | Once for each, when its file is first found to have gone or to be another size |
| `download finished at=launch` | The check took up audio that had been stored but never recorded. It has `bytes`, but no `status` |
| `download records were damaged, so recovered` | `downloads` is how many were recovered, also of those taken up by the check's step 2 |
| `left-over download files deleted`, `download files with no record left alone` | `files` and `bytes`. No name, as there is no record |
| `downloads not checked` | The check failed part way. It is tried again each time that the app is opened. Only the first failure of each launch is written |
| `woken for downloads` | iOS woke or launched the app to report on them |
| `changing to the stored copy`, `stored copy can't be played, so streaming`, `past the end, so moved back` | What the player did. `loading` has `from=stored` or `from=stream` |

**To show that a download finished while locked**, find its `download finished` between `phone locked` and `app to foreground`, and compare the times.

## Queued episodes (ticket 10)
Each queued episode is given with its `localCopy`. The one fetched ahead has its own `EpisodeSource`, with `downloads.copy(of:)` looked up as it is made **and again when its turn comes**. If a copy has come or gone since, it is loaded afresh. If the copy fails ahead, its stream is fetched instead. `putInPlace` sets its place, so one past a copy's end goes back to 5 s before that end once it plays.

**A removed copy is let go of at once** (ticket 14), as an open file may keep its space (inferred). The app stops the episode if it is loaded. As a removal is asked for, JavaScript's `localCopy` gives null, so it sends the queue again. If the next episode's copy has been opened ahead and is no longer there, `setQueue` drops it, also while paused. That can't come before the removal: `downloads.copy(of:)` waits for it. For a sequential successor outside the manual queue, the queue update may never run. After removing the file, the downloader also notifies the player directly on the main queue to release the matching prefetch. Playback of the current item continues. The Swift fake-engine test covers removal while paused. Actual disk space recovery remains a device check.

## Downloads from earlier builds of the iPhone app
**Nothing has been decided or deleted. It is the owner's choice.** Before ticket 13, the iPhone app used the web's downloads, kept in the page's own storage (OPFS, with `download:` records in web storage). Native code can't play them. **They are neither moved nor deleted.** They no longer show, their episodes can be downloaded again, and **they go on taking up space that the app can't free**. The spec says not to move the installed web app's, but says nothing of deleting these. So deleting them needs the owner's say. To do that, remove every file in OPFS and the `download:` records, in the iPhone app only. The installed web app had storage of its own, which none of this touched. It is retired (ADR 3), and the owner has deleted it from the home screen. **Don't suggest deleting the app**: that deletes the new downloads too.

## Signing out, and the space shown
Expiry preserves the known listener’s downloads and allows offline playback. Explicit sign-out and switching listeners after expiry both stop playback and invalidate the old binding. The app cancels that directory’s background tasks and artwork fetches, removes the directory, then removes its index. If cleanup fails, the keychain marker keeps the next login blocked until retry succeeds, including across launches. A new download after sign-out uses a different directory UUID, even for the same listener and episode.

Offline artwork comes only from the bound store. Artwork requests bypass the shared HTTP cache. A change of listener invalidates pending lock-screen images too.

**The space shown is the audio alone**: not the artwork or records, nor a file that is lost but still partly there.

## Not known until a phone shows it
- whether iOS ever reports on a download while the records can't be read, and if the file can be moved then
- how soon iOS deletes its own part of a cancelled download, and gives the space back
- whether 5 s is enough for iOS's reports. If not, a download may be fetched twice. A whole file that comes late is still taken, but what it gives to go on from is passed over
- what iOS says when it can't go on from what it kept, and so whether that download really starts again
- whether a download finishes while the phone is locked, and how soon iOS delivers it
- what a real dropped connection does, and whether a host in use can resume. What `countOfBytesReceived` includes for one that was resumed isn't known either, so it never lowers what is shown
- what iOS reports after a force-quit, when, and whether it gives resume data
- whether iOS launches the app in the background to report, and if a scene connects then
- whether the player opens every type of stored file, and how exact its length is. Apple's player may only estimate the length of some MP3s. If that is too short, a place near the end could be taken to be past it
- how a file seeks while stored, and its picture on the lock screen with no network

## Audiobooks

Library and Book details offer Download for supported single-file recordings with a validated direct track and known length. Downloads includes their sizes in the device total. Deleting a finished copy stops that book if loaded and keeps its listening history.

- `Audiobookshelf` resolves the recording and supplies authorization in native code. `BookDownloads` uses the podcast background session and a separate `DownloadStore` under `Application Support/BookDownloads/<connection UUID>`. Reports identify the connection, attempt and opaque recording ID. They can arrive before the app opens. A removed directory or superseded attempt cannot accept a late file.
- The final URL, response, encoding and byte count must match the requested audio. The player reads bounded ranges locally before asking for a token. The stored catalog entry and chapter markers can restore a downloaded book if iOS evicts the shelf cache. If a refresh changes the track or removes the item, Downloads still offers removal.
- The page rereads native state on changes and foreground return. iOS handles transient interruptions. When iOS gives up, the app can retry on opening, reconnect or request. Resume data may contain authorization, so it stays in memory and is used only with the same URL and credential. A retry after process exit or token rotation can start from zero.
- Disconnect, sign-out and switching Audiobookshelf identities clear the old connection’s files and cancel its tasks. Reconnecting to the same verified listener, server and library keeps the copies. Podcast files have a separate lifecycle.
