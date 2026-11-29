# Downloads on the iPhone (ticket 13, 2026-11-29)

**No phone has run any of this yet.** "Read" means read by ticket 13 that day, on Apple's pages or in a plugin's released code. "Research" was found before the ticket and not checked again. "Inferred" is reasoning.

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
- **`DownloadStore.swift` decides everything that can be decided without iOS**, and its tests run on macOS. `DownloadAnswer.swift` decides if what a host sent is the episode, and `WaitingEvents.swift` when to call iOS's handler.
- **One serial queue** has all of it, and iOS's reports come on it too. So no two things happen at once, and a file is moved before iOS deletes it. The main queue waits for this one to look up a stored copy, **so nothing on this one may wait for the main queue**.
- **JavaScript** (`src/iphoneDownloads.ts`) shows what native code reports, and starts what it is asked to. It passes over a state with a lower `version`. Native code sends none in the background, so JavaScript reads the state on each return. Every sign-in shows the same downloads, with any still running.
- **The player**: `load` and `play` each say where the stored copy is (`localCopy`), and native code also looks for itself, as one can come or go while JavaScript is stopped. So the lock screen's play uses a new copy too. At launch, the player waits for the first answer from native code, right or wrong, before it loads an episode. Otherwise it would load the last one from its stream.
- **Which file is played** (`EpisodeSource.swift`): the copy, from when a paused episode is next played, or when a playing stream runs out of audio or has to be loaded again. A stream that is playing on is left alone. A copy that never becomes ready to play is passed over for the stream until the episode is next loaded.
- **The place** is kept as it is, in seconds. If it is at or past a shorter copy's end, the episode goes back to 5 s before that end **once it is played**, as it would otherwise end at once. Since ticket 11, streams do the same, and a file that ends at once with nothing played isn't finished: see "A place at or past the file's end" in [listening-changes.md](listening-changes.md). Until then it isn't moved: that would be a listening change that nobody made. It may not be the same moment in the episode (28 s apart in the spike).

## What is kept on the phone
All of it is in `Application Support/Downloads/`. That isn't shown in the Files app, and isn't a cache that iOS clears.

| File | What it is |
|---|---|
| `downloads.json` | A record for each download: the episode as JavaScript gave it, and the address, state and try (`attempt`). It is written before a task is started |
| `<name>.mp3`, `.m4a`, … | The audio. The player goes by the ending, so it comes from the host's type, then the address, then `.mp3`. `<name>` is random and stays the same for all of a download's tries. The record has the file's name and **never its path**, as the app's folder moves with updates |
| `<name>.resume` | What iOS gave to go on from. It can be used once, so it is deleted when the next task starts. It holds the address |
| `<name>.artwork` | The show's picture, at most 1024 pixels a side, for the lock screen with no network. It is found by its address, so one download's picture also serves the show's other episodes |

- The folder and each file are left out of backups, and can be read while locked **once the phone has been unlocked since it started**. Both are set again each time a file is made, moved or replaced, as [that can undo them](https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup) (read). Apple calls leaving something out of backups guidance and not a guarantee. If it can't be set, the log says `download file not protected`.
- **Records that can't be read are not an empty list.** Nothing is then started, removed or cancelled, and the file is never replaced. If they were ever damaged, downloads would stay stuck: nothing mends them.
- **The records must stay readable by later versions.** A new field has to be optional. A new state or reason can't be read by an older build.
- The picture's address comes from the library as last seen (`copiedPodcasts`). The picture is fetched as the download starts. If that fails, it is tried again when JavaScript next reads the downloads, such as on return. If the phone is locked at once and next opened offline, there is none. The audio never depends on it.

## What iOS does
Read, unless it says otherwise:
- A [background session](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/background(withidentifier:)) carries on if iOS suspends or ends the app. **Closing the app from the app switcher cancels all of its downloads**, and iOS won't launch the app for them until the owner opens it.
- It [waits for the network, and follows redirects without asking](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background). That includes redirects to other hosts. App Transport Security should still refuse one to `http://` (inferred).
- [It resumes by itself](https://developer.apple.com/documentation/foundation/pausing-and-resuming-downloads) after a dropped connection. After a [timeout](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/timeoutintervalforrequest) it tries again, for up to 7 days.
- **A download started in the background [is put off](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/isdiscretionary)** to when it suits iOS, and the wait grows each time the app is woken. So only an open app starts or resumes one, and only JavaScript decides to. No finish time is promised even then.
- To resume, [the file mustn't have changed](https://developer.apple.com/documentation/foundation/urlsessiondownloadtask/cancel(byproducingresumedata:)). The host has to send an `ETag` or `Last-Modified`, and parts of a file. iOS must still have its temporary file. **So keeping what was fetched can't be promised for every host**, least of all one that puts adverts in each copy. The `from` on `download resumed` says where it really went on from, which [can be 0](https://developer.apple.com/documentation/foundation/urlsessiondownloaddelegate/urlsession(_:downloadtask:didresumeatoffset:expectedtotalbytes:)).
- **[`didCompleteWithError`](https://developer.apple.com/documentation/foundation/urlsessiontaskdelegate/urlsession(_:task:didcompletewitherror:)) says nothing of the host's answer**, and a "not found" page is stored as a file. So the status, type and size are checked. A 206 is a whole file too, if it was resumed: its size is in `Content-Range` (inferred).
- iOS's handler is called once all it reports has been dealt with, as [its page](https://developer.apple.com/documentation/foundation/urlsessiondelegate/urlsessiondidfinishevents(forbackgroundurlsession:)) says. One sentence in Apple's guide suggests that the file comes after that. The session is made before iOS gives the handler, so either can come first.
- **Nothing says that all reports have come**, and an ordinary launch may not get `urlSessionDidFinishEvents`. A download with no task may be about to be reported as finished, so it gets 5 s (`reportTime`) before it counts as cut off. If its whole file still comes after that, it is taken, and any new try is cancelled. An earlier try's failure is passed over.

## When iOS gives up on a download
Without resume data, it starts again from nothing.
- **Interrupted**: there is resume data, iOS cancelled it, the network was at fault, or the file was cut short. If the app is open and online, it is resumed at once, but only if iOS kept more of it than on any earlier failure. That stops a file that always fails at the same place from being fetched over and over. Otherwise, it is resumed when the app comes back or the network does, or with Resume. **At launch it isn't: that is ticket 14's.**
- **Failed**: the host sent something else, there is no room, or another error. It is then up to the owner. The reason is kept through relaunches. The web's isn't.

## In the playback log
Each names its episode, and none has an address, host or path.

| Line | Details |
|---|---|
| `download started` | `resuming` says if it has resume data |
| `download resumed` | `from` is the byte that iOS went on from. iOS's own resuming after a dropped connection may have no line at all |
| `download finished` | `bytes`, and the host's `status` |
| `download interrupted` | `kept` is how many bytes can be gone on from. Also the error, or `why=no-task`. `cancelled` is [iOS's reason](https://developer.apple.com/documentation/foundation/urlerror/backgroundtaskcancelledreason-swift.enum): 0 is that the app was closed from the app switcher, 1 that Background App Refresh is off, and 2 that the phone was short of something (research) |
| `download failed` | `reason`, with the error or the `status` |
| `woken for downloads` | iOS woke or launched the app to report on them |
| `changing to the stored copy`, `stored copy can't be played, so streaming`, `past the end, so moved back` | What the player did. `loading` has `from=stored` or `from=stream` |

**To show that a download finished while locked**, find its `download finished` between `phone locked` and `app to foreground`, and compare the times.

## For ticket 14
`remove`, `list` and `removePodcast` work, so that the screens built on them do, but only in the plain cases:
- **Removing** deletes the files and then the record, and cancels the task. If a file can't be deleted, the record stays and the download is still shown. If the app ends between the two steps, the record may be left without its file. **It writes no line in the log.** A report that comes after the record has gone is passed over. iOS deletes its own partial file, and no page says when.
- **At launch**, tasks that nothing waits for are cancelled, and downloads with no task become interrupted after 5 s. Not done:
  - resuming those interrupted before the app was opened, as after a force-quit. Wait for reports before doing that. If the report comes after the first read, one may already be resumed at once, as above
  - showing `lost` for a `downloaded` record whose file has gone. It has no `url`, so the badge shows although the episode streams. Native code has no `lost` status yet
  - checking a stored file's size
  - files with no record, and a file that was moved but not recorded: its name is the record's `name` and an ending. **Never delete files when the records can't be read**
- **The space**: only the audio's size is shown, not the artwork's.
- **The player**: `removeDownload` in the app stops the episode first, if it is loaded. For the next queued episode, native code can have the stored copy open already (`Ahead` in `QueuePlayer`). If it has been deleted by its turn, the stream is loaded (`takeFile`). Until then, the open file may keep its space (inferred).
- Signing out keeps downloads, as on the web.

## Queued episodes (ticket 10)
Each queued episode is given with its `localCopy`. The one fetched ahead has its own `EpisodeSource`, with `downloads.copy(of:)` looked up as it is made **and again when its turn comes**. If a copy has come or gone since, it is loaded afresh. If the copy fails ahead, its stream is fetched instead. `putInPlace` sets its place, so one past a copy's end goes back to 5 s before that end once it plays.

## Downloads from earlier builds of the iPhone app
Before ticket 13, the iPhone app used the web's downloads, kept in the page's own storage (OPFS, with `download:` records in web storage). Native code can't play them. **They are neither moved nor deleted.** They no longer show, their episodes can be downloaded again, and **they go on taking up space that the app can't free**. The spec says not to move the installed web app's, but says nothing of deleting these. So deleting them needs the owner's say. To do that, remove every file in OPFS and the `download:` records, in the iPhone app only. The installed web app has storage of its own, which none of this touches. **Don't suggest deleting the app**: that deletes the new downloads too.

## Not known until a phone shows it
- whether a download finishes while the phone is locked, and how soon iOS delivers it
- what a real dropped connection does, and whether a host in use can resume. What `countOfBytesReceived` includes for one that was resumed isn't known either, so it never lowers what is shown
- what iOS reports after a force-quit, when, and whether it gives resume data
- whether iOS launches the app in the background to report, and if a scene connects then
- whether the player opens every type of stored file, and how exact its length is. Apple's player may only estimate the length of some MP3s. If that is too short, a place near the end could be taken to be past it
- how a file seeks while stored, and its picture on the lock screen with no network
