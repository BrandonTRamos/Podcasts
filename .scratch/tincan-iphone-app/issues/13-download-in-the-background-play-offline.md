# 13: Download in the background, play offline

**What to build:** On the iPhone app, an episode downloads through iOS's background transfers, carries on with the phone locked, and then plays with no network. Start with an existing download plugin behind the downloads service; write our own Swift only if it fails on the phone. The downloads screen and removal are ticket 14. (Spec: Native downloads; stories 57 to 61, 64 to 67, 71.)

**Blocked by:** 05, 06, 07, 12

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** `docs/iphone/capacitor-and-swift.md`, "Capacitor plugins from npm": **the macOS builds don't run npm, so an npm plugin breaks them until a step is added to both**. The signing job is one of them. Today it runs no npm, by the rule in `README.md` ("Secrets") and `iphone-release.yml`. If the plugin needs that step, change both in the same pull request, and say so plainly in its description, for the owner to review before merging. Our own Swift wouldn't need it. Also read the lockfile trap there. This ticket ends ticket 05's limit that downloads in the iPhone app don't play offline, so take that out of the README. And `DownloadsService` and `Downloads` in `src/services.ts`: `open` is called at each sign-in, and subscribers must be told at once when a stored copy changes, as the upcoming queue given to the player depends on it (`src/upcoming.ts`). For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] The iPhone app's services hand the app a downloads service built on native code; the web app's is unchanged
- [x] A download starts from the same control as on the web, and shows progress
- [x] It carries on with the app in the background and the phone locked, and finishes there
- [x] A dropped connection resumes by itself, keeping what was fetched
- [x] A finished download shows the downloaded badge
- [x] The file is kept in the app's own support directory: not in the Files app, not where iOS clears caches, not backed up to iCloud
- [x] An episode from any host downloads directly; the fallback for blocked hosts is not used on the iPhone
- [x] The player plays the stored copy whenever an episode has one, including for an episode already loaded from the stream. The two can differ in length, probably because of their adverts (28 s in the spike): the position is kept as it is, and never past the stored copy's end
- [x] A stored episode plays with no network, with seeking, any speed from 0.5x to 3x and lock-screen controls
- [x] It plays with no network even when the session has expired
- [x] A download starting, finishing and failing are each a line in the playback log
- [x] Which plugin was used, or that our own was written and why, is recorded under `## Comments`
- [x] Tests drive the whole app over the fake native bridge: start, progress, finish and resume show on screen, and the player is given the stored copy
- [x] On the phone: a download finishes with the phone locked, then plays at 3x in airplane mode. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. On GitHub's runners (Xcode 27.1), the app compiles with no Swift warnings and all 166 Swift tests pass, 41 of them new. **No phone has run any of this.** How it works, what is kept on the phone, what iOS does and doesn't promise, how to read a download in the log, and what tickets 10 and 14 need are in `docs/iphone/downloads.md`.

**Our own Swift was written, not a plugin.** The decision was made before this ticket started, and its reasons were checked here. One of the two free plugins with background downloads never uses what iOS gives for resuming, and can lose a download that finishes before it has loaded. The other refuses a file that comes from another origin, and podcast addresses usually redirect. Neither leaves the audio out of backups, and both would bring npm and someone else's Swift into the signing job. `downloads.md` has the details, and says which parts weren't checked again. The spec, the README and the notes now say this. **No npm package, workflow or backend file has changed.**

**Not ticked**: everything that depends on what iOS or Apple's player really does, also where the app's half is tested over the fake. `DownloadStore`, `DownloadAnswer`, `WaitingEvents` and `EpisodeSource` (records and files, what a host sent, iOS's handler, and the choice of file and place) have Swift tests. `Downloader.swift`, its plugin, the protection and backup settings, the log lines and the changes to `QueuePlayer.swift` are only compiled.

**Decided, and why**

- **The session is made as the app launches**, and needs neither the window nor JavaScript, as iOS can launch the app only to report on a download.
- **Only an open app starts or resumes a download**, as iOS puts off what is started in the background. iOS itself carries on after a dropped connection. If it gives up, the download is resumed at once, as long as more was kept than after any earlier failure. Otherwise it waits for the app to be opened again, the network, or Resume. **What was fetched can't be kept for every host**: it depends on the host and on iOS.
- **A file is taken only after a check** of the host's answer, its type and its size, as iOS stores an error page like any other file. The fallback for blocked hosts isn't used. Addresses are `https`, as for streams.
- **Native code looks for the stored copy itself**, as well as being told of it by JavaScript, as one can come or go while JavaScript is stopped. So play on the lock screen uses a new copy too. A stream that is playing isn't interrupted: the copy takes over when it is next played, or when the stream runs out.
- **A copy that can't be played gives way to the stream**, as a host can send a file whose type is wrong. A copy that fails because iOS has restarted what plays audio (ticket 08) doesn't count.
- **A place past the copy's end goes back to 5 s before it, but only once played**. Played from its end, the episode would be marked played at once. Moved while paused, that would be stored as a listening change that nobody made (ticket 09). This also covers a place saved on another device. Otherwise the place is kept in seconds, so it can be a slightly different moment.
- **At launch, the player waits until native code has said what is stored**, or the last episode would be loaded from its stream.
- **The artwork is kept with the download**, as ticket 07 asked, made smaller. If it can't be fetched, the download goes on, and it is tried again later. **If the phone is locked just after starting a download, and next opened offline, there may be none.** Its address comes from the copy of the library already on the phone, so the screens didn't change.
- **A failed download says why after a relaunch too.** On the web, that is forgotten.

**What earlier builds of the iPhone app stored** stays on the phone. Nothing is moved or deleted. Those downloads no longer show, and their episodes can be downloaded again. **They go on taking up space, and the app can't free it.** The spec doesn't say to delete them, so that is the owner's choice. `downloads.md` says how it could be done. The installed web app's own downloads aren't touched.

**Left for ticket 14**, which has since done it. Cancelling, deleting and unsubscribing use a simple removal, so that the existing screens work, but it has no line in the log, and doesn't clean up if the app is ended part way. At launch, a download with no task shows as interrupted after 5 s, and isn't resumed. **A missing file still has its badge**, though its episode streams.

**The web build**: all 10 files are byte for byte those built from the integration branch (`414cb86`), with and without a configuration.

**Found while building or merging**

- Seen in review, and now with a Swift test: how much could be resumed was lost if iOS reported on a download after it had been taken to be cut off.
- With no test, as it is in `QueuePlayer.swift`: a place saved on another device, past the end of a copy that was already loaded, would have ended the episode as soon as it was played.
- The first test of an expired session didn't test one, as its sign-in didn't know that the phone was offline. It does now.

**Not verified, and only a phone can show it**

- everything not ticked, and all that `downloads.md` lists under "Not known until a phone shows it"
- **an expired session on a phone.** It is tested only in the app. Tokens last about an hour, so opening TinCan in airplane mode after a longer time would try it. Ticket 15 changes sign-in
- that iCloud really leaves the files out: Apple calls the setting guidance. If setting it fails, the log says so
- a dropped connection in the background, a full phone, and a launch before the phone is first unlocked. The first is hard to time, so step 3 tries one with the app open

**For the owner to try** (a build of this branch, with Automatic Updates off; about two minutes locked is the most):

1. On Wi-Fi or mobile data, choose a **long** episode that isn't downloaded, from a show with artwork. Tap Download, check that the progress moves, wait a few seconds for the artwork, then lock the phone **before it finishes**. Leave it face down for up to two minutes, then open TinCan. It should have the Downloaded badge. Copy the playback log: `download finished` must be between `phone locked` and `app to foreground`. If it had finished before the lock, try a longer one.
2. Turn airplane mode on, with Wi-Fi off. Close TinCan from the app switcher and open it again. Play that episode at 3x and 0.5x, seek, and skip both ways. Lock the phone: the artwork and controls show, and work. Episodes that aren't downloaded can't be played. Turn airplane mode off, and copy the log: it should say `loading from=stored`, with no `download file not protected`.
3. Start another long download, and leave TinCan open. Part way, turn airplane mode on for about 20 s, then off. It should carry on by itself without starting over. Copy the log. If there is a `download resumed` line, its `from` says where it went on from. There may be none.
4. Stream an episode that isn't downloaded, and pause it part way. Download it, then play it **from the lock screen**. It should play on from the same time, though perhaps not the same words, and the log should say `changing to the stored copy`.
5. If it is easy, download from shows on two or three different hosts. They should all work the same way.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Steps 2 and 3 need the phone offline, so those go together, to be read first. Step 2 closes TinCan, so **nothing may be downloading then**. A copied log may hold more than is needed, so keep it out of the repo, and record only what it shows. Each is one try, so say so.

### 2026-11-29: after the review of the integration branch

- **What earlier builds stored is still the owner's choice, and nothing has been deleted.** The notes on it, and on how it could be deleted, had been lost from `downloads.md`. They are back, under "Downloads from earlier builds of the iPhone app". The pointer above to its section for ticket 14, which is gone, has been corrected.
- **A stored copy that breaks part way, offline**, now gives up and shows the message, and isn't tried for ever (ticket 05's note).
- **Native code could tell JavaScript of a download just after the app had gone to the background**, as it checked on another queue. It now checks on the main thread as it sends. This is only compiled.

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**None of this ticket's steps was tried on the phone.**

**Accepted without being tried:** all of it: finishing with the phone locked, carrying on after the network drops, playing in airplane mode, and changing from the stream to the stored copy.
