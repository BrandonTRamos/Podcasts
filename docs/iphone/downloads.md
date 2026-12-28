# Downloads on the iPhone

The rules that hold now. Why we wrote our own Swift, and what earlier builds did, are in [downloads-history.md](downloads-history.md).

**Nothing here has been tried on a phone.** Tickets 13 and 14 are `done` because the owner accepted them untried. "Read" means read that day by ticket 13 (or 14, where it says so), on Apple's pages or in a plugin's released code. "Research" was found before the ticket and not checked again. "Inferred" is reasoning.

## Rules to keep
Each section below is about one subject: read the one you are changing.
- **Don't add an npm plugin for this.** The two free ones with background downloads can't do what is needed (read in their code), and any would bring npm and someone else's Swift into the signing job. [The evidence](downloads-history.md#our-own-swift-not-a-plugin).
- **Don't change the background session's identifier**: downloads in progress would be lost.
- **Nothing on the downloads' serial queue may wait for the main queue**, which waits for it to look up a stored copy.
- **The records must stay readable by later versions.** A new field has to be optional. An older build can't make out a record with a new state or reason. From ticket 14 on, it keeps that record and its files as they are, but doesn't show the download. **A renamed field has to keep its stored name** (`CodingKeys`), as `Download.Wanted` is stored as JSON. So is the log's `LogFile.Line`.
- **Leave the web's old downloads alone, unless the owner asks.** iPhone builds before ticket 13 kept them in the page's own storage. They still take up space that the app can't free. **Don't suggest deleting the app to free it**: that deletes the new downloads too. [What is there, and how it could be deleted](downloads-history.md#downloads-from-earlier-builds-of-the-iphone-app).

## How it fits together
- **iOS fetches the files**, in one background session (`Downloader.swift`). It is made in `didFinishLaunching`, always with the same identifier and settings. It isn't made by the plugin or a scene, as iOS may launch the app in the background only to report on a download. Whether a scene then connects isn't known.
- **`DownloadStore.swift` decides everything that can be decided without iOS**, and its tests run on macOS. `DownloadRecords.swift` keeps the records and recovers damaged ones. `DownloadAnswer.swift` decides if what a host sent is the episode, `ReportWait.swift` when iOS has had its time to report, and `WaitingEvents.swift` when to call iOS's handler.
- **One serial queue** has all of it, and iOS's reports come on it too. So no two things happen at once, and a file is moved before iOS deletes it.
- **JavaScript** (`src/iphoneDownloads.ts`) shows what native code reports, and starts what it is asked to. It passes over a state with a lower `version`. Native code sends none in the background, so JavaScript reads the state on each return. `Downloader` checks that on the main thread as it sends (`isAway`). Each binding to a listener gets a fresh ID. Reads, starts, removals and events carry that ID. Native code rejects stale requests and JavaScript drops stale replies, including ones that arrive before the new listener’s first read.
- **Byte counts.** Status changes send full snapshots. Between them, a progress event includes all active transfers and the version of the last complete event in `since`. It can only change counts on existing downloads. A page missing that version recovers a full snapshot before applying counts. This keeps file verification off the progress path. Only a full report can reveal a verified URL or an Ad-free marker.
- **Shared artwork.** Within one listener’s folder, downloads with the same artwork address share a fetch. Each episode gets a separate filename linked to the same image where possible. Removing one leaves the others usable. Late responses check the binding and the current address before storing anything.
- **The player**: `load` and `play` each say where the stored copy is (`localCopy`), as a hint. Swift resolves files only through the active download store, even when the page supplies a path. So the lock screen's play uses a new copy too. At launch, the player waits for the first answer from native code, right or wrong, before it loads an episode. Otherwise it would load the last one from its stream.
- **Which file is played** (`EpisodeSource.swift`). A prepared stream remains pinned across pauses, stalls and reloads. The next fresh selection prefers a verified local copy. An ordinary stream can switch to the copy, from when a paused episode is next played, or when a playing stream runs out of audio or has to be loaded again. A stream that is playing on is left alone. A copy that never becomes ready to play is passed over for the stream until the episode is next loaded.
- **The place** is kept as it is, in seconds. If it is at or past a shorter copy's end, the episode goes back to 5 s before that end **once it is played**, as it would otherwise end at once. Since ticket 11, streams do the same, and a file that ends at once with nothing played isn't finished: see "A place at or past the file's end" in [finished-episodes.md](finished-episodes.md). Until then it isn't moved: that would be a listening change that nobody made. It may not be the same moment in the episode (28 s apart in the spike).

## Prepared podcast recordings

A new download checks the active Listener's [prepared access](native-audio.md#prepared-podcast-streams) when automatic skipping is enabled. An existing copy wins. An interrupted ordinary transfer stays ordinary. If automatic skipping is off or no prepared recording is available, iOS downloads the enclosure. Removing the episode or rebinding the Library invalidates a pending lookup.

New prepared downloads include the [edited recording and timing map](native-audio.md#edited-recordings-version-2) in the same verified receipt. They play offline after cloud expiry. Changing the setting leaves saved files intact. Play Original streams the publisher’s version online without replacing the download. A listener who downloaded before processing finished can remove that copy and start a fresh download to get the edited version.

**Ad-free** marks a verified version 2 download. **Ad-free ready** means the recording is available online. **Ad-free online** beside a different download indicates that the saved copy is unchanged. These markers reflect completed processing, including a completed review that found no confirmed ads. If an online stream stalls while offline, Pause followed by Play can recover from a verified download. Pausing while audio is still buffered keeps the selected stream.

- The stored address remains the enclosure. The optional prepared manifest pins an attempt to the recording, digest and object version. A prepared task has a `prepared:` marker on its attempt so a late file cannot satisfy a new ordinary download, or vice versa.
- iOS can resume its background task itself. If it hands back resume data for a prepared recording, that data can contain the signed URL. The app keeps it only in memory while the original grant is valid and renews access for the same manifest before trying again. After process exit, the app can start again from zero. A 401 or 403 allows one fresh attempt. If a pinned grant cannot be renewed the download stays interrupted and shows an unavailable message. Retry can resume that version. Cancelling in Downloads discards the partial transfer and lets a fresh download use the enclosure if the recording is still unavailable.
- Only the complete assembled file can become playable. The store checks the size and SHA-256 digest, including during crash recovery, then records the verified file and manifest together. Subsequent reads check the episode, manifest fingerprint, inode, change time and size. Changed files are unavailable immediately. At launch the download queue can recover an intact copy whose inode or change time changed, even if a prior build marked it lost. The old episode and manifest receipt must still match. A separate serial queue hashes one suspect file at a time in 256 KiB chunks. While verification is pending the copy has no playable URL and appears in progress. Selecting that episode puts it next in line and waits asynchronously before choosing a source. Only the original account binding and download attempt, with the regular file still matching its pre-hash identity, size and full digest, can receive a refreshed receipt. Missing or mismatched copies stay unavailable. Deletion removes the containing record and its recovery copy.
- The player receives the local file and its manifest together, including on queue advance and after cloud expiry. A changed manifest prevents promotion of previously prefetched audio at the same path. Playback needs no grant for a verified file.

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

## What iOS does
Read, unless it says otherwise:
- A [background session](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/background(withidentifier:)) carries on if iOS suspends or ends the app. **Closing the app from the app switcher cancels all of its downloads**, and iOS won't launch the app for them until the owner opens it.
- It [waits for the network, and follows redirects without asking](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background). That includes redirects to other hosts. App Transport Security should still refuse one to `http://` (inferred).
- [It resumes by itself](https://developer.apple.com/documentation/foundation/pausing-and-resuming-downloads) after a dropped connection. After a [timeout](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/timeoutintervalforrequest) it tries again, for up to 7 days.
- **A download started in the background [is put off](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/isdiscretionary)** to when it suits iOS, and the wait grows each time the app is woken. So only an open app starts or resumes one, and only JavaScript decides to. No finish time is promised even then.
- To resume, [the file mustn't have changed](https://developer.apple.com/documentation/foundation/urlsessiondownloadtask/cancel(byproducingresumedata:)). The host has to send an `ETag` or `Last-Modified`, and parts of a file. iOS must still have its temporary file. **So keeping what was fetched can't be promised for every host**, least of all one that puts adverts in each copy. The `from` on `download resumed` says where it really went on from, which [can be 0](https://developer.apple.com/documentation/foundation/urlsessiondownloaddelegate/urlsession(_:downloadtask:didresumeatoffset:expectedtotalbytes:)).
- **[`didCompleteWithError`](https://developer.apple.com/documentation/foundation/urlsessiontaskdelegate/urlsession(_:task:didcompletewitherror:)) says nothing of the host's answer**, and a "not found" page is stored as a file. So the status, type and size are checked. A 206 is a whole file too, if it was resumed: its size is in `Content-Range` (inferred).
- iOS's handler is called once all it reports has been dealt with, as [its page](https://developer.apple.com/documentation/foundation/urlsessiondelegate/urlsessiondidfinishevents(forbackgroundurlsession:)) says. One sentence in Apple's guide suggests that the file comes after that. The session is made before iOS gives the handler, so either can come first.
- **Nothing says that all reports have come**, and an ordinary launch may not get `urlSessionDidFinishEvents`. A download with no task may be about to be reported as finished, so it gets 5 s (`ReportWait`) before it counts as cut off. **If the app was suspended meanwhile, it gets another 5 s**, as iOS doesn't report then. For ordinary downloads, if its whole file still comes after that, it is taken, and any new try is cancelled. Prepared downloads accept only the current attempt. An earlier try's failure is passed over.

## When iOS gives up on a download
Without resume data, it starts again from nothing.
- **Interrupted**: there is resume data, iOS cancelled it, the network was at fault, or the file was cut short. If the app is open and online, it is resumed at once, but only if iOS kept more of it than on any earlier failure. That stops a file that always fails at the same place from being fetched over and over. Otherwise, it is resumed when the app is opened or comes back, when the network returns, or with Resume. **The first three wait until iOS has had its time to report** (`settled` in the state), also on those with no task. So one that has in fact finished isn't fetched again, and what iOS gives to go on from isn't passed over. After a launch, that is at least 5 s. It is then resumed even if nothing was kept, but only once each time that the app is opened. That is how one cut off by a force-quit goes on.
- **What iOS kept is no use** (`startsAgain`): a download that was going on from it ends with an error that isn't the network's, a cancellation or a full phone, and with nothing new to go on from. Or the host says that there is no such part of the file, or the file comes up short. It starts again by itself at once, from nothing. If that fails, it has failed. Which error iOS really gives isn't known.
- One that is being removed is never resumed.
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
- The page rereads native state on changes and foreground return. Byte-only notifications carry no recording details. A screen showing progress requests just the active attempt IDs and byte counts. A different set of attempts forces a full read. Without a visible progress display, a later subscriber catches up once. One read can be in flight and a queued status read takes precedence over progress. A foreground resume stays pending until a complete snapshot arrives.
- Cover requests start as rows approach the screen. Successful results are shared across views for this connection and bounded to 24 images and 4 MiB of base64 characters. A connection change drops that cache. Failed cover reads can retry.
- iOS handles transient interruptions. When iOS gives up, the app can retry on opening, reconnect or request. Resume data may contain authorization, so it stays in memory and is used only with the same URL and credential. A retry after process exit or token rotation can start from zero.
- Disconnect, sign-out and switching Audiobookshelf identities clear the old connection’s files and cancel its tasks. Reconnecting to the same verified listener, server and library keeps the copies. Podcast files have a separate lifecycle.
