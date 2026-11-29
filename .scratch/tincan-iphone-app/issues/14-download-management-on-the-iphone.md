# 14: Download management on the iPhone

**What to build:** On the iPhone app, the downloads screen and everything around a stored episode work as they do on the web: seeing what is stored, removing it, and trusting the badge. (Spec: Native downloads; stories 62, 63.)

**Blocked by:** 13

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** ticket 13's comments, `docs/iphone/README.md`, and `docs/iphone/downloads.md`: everything that deletes a file, and how damaged records are recovered. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] The downloads screen lists stored episodes and transfers in flight, with the sizes and the space used that the web app shows
- [x] A transfer in flight can be cancelled, and nothing of it is left on the phone
- [x] Removing a download frees its space
- [x] The downloaded badge is checked at launch against what is really on the phone
- [x] A download that finished while the app was not running is found at the next launch
- [x] Transfers cut off by a force-quit resume on the next open
- [x] Unsubscribing from a podcast removes its stored episodes, as on the web
- [x] Each removal is a line in the playback log
- [x] Tests drive the whole app over the fake native bridge: the list, cancel, remove and the check at launch
- [x] On the phone: a download is removed and the space returns; a transfer cut off by a force-quit resumes. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. On GitHub's runners, the app compiles with no Swift warnings and all 211 Swift tests pass, 25 of them new. **No phone has run any of this, and ticket 13's phone check hasn't been done either.** What deletes a file, how damaged records are recovered, the check at launch and the log's new lines are in `docs/iphone/downloads.md`.

**Not ticked**: everything that depends on what iOS really does, also where the app's half is tested over the fake. That is the list and its sizes (iOS gives the progress), cancelling, the space coming back, a download that finished while the app wasn't running, resuming after a force-quit, the log lines, and the phone check. **The badge and unsubscribing are ticked on their tests alone**: whole-app tests over the fake, and Swift tests of finding a missing file and of deleting real files. `Downloader.swift`, which joins the two halves and writes the log lines, is only compiled.

**Decided, and why**

- **A removal is marked in the records before anything is deleted.** Without that, a download cancelled just before the app ended could have been resumed at the next launch, and a deleted one would have shown as lost. The next launch finishes it. If the mark can't be written, as on a full phone, the files are deleted all the same: removing is how the owner makes room. If a file can't be deleted, the download is kept and still shows, and its audio is the last to go.
- **Each download has a copy of its record beside its audio.** If `downloads.json` is damaged or gone, what is there is set aside, and the downloads are recovered from these copies. Records that can't be read, as before the phone is first unlocked, aren't damaged ones: nothing is changed, and a download that finishes meanwhile is kept until they can be.
- **Files with no record are deleted only at launch, and only if no record can be missing.** They are left alone, with a line in the log, for good once records have been damaged, and while there is a record that this build can't make out. Audio with a copy of its record beside it is normally taken up again: `downloads.md` has the exceptions. Only files named as TinCan names a download's are ever touched.
- **The check at launch runs before iOS can report anything.** It and iOS's reports are on one queue, so nothing finishes while it runs. Files that iOS is still fetching aren't in that folder.
- **A record that this build can't make out is kept as it is**, so going back to an older build and forward again doesn't lose it. Ticket 13's build can't do that.
- **A stored file of another size counts as lost**, like one that has gone. What is left of it stays until the owner downloads it again or dismisses it. No download is started again by itself for being lost.
- **Nothing is resumed until iOS has had 5 s to report**, when the app is opened or the network returns. This doesn't count time that the app was suspended. Otherwise, a finished download could be fetched again, or what iOS kept could be passed over. After that, every interrupted one is resumed, even if iOS kept nothing: after a force-quit, it may not. The two exceptions are the owner's own tap, and a download that iOS has just reported on and kept more of than before. Those go on at once.
- **If iOS can't go on from what it kept, the download starts again from nothing, once**, and doesn't just fail. This is a precaution, as nobody has seen what iOS says then.
- **The space shown is the audio's**, as on the web. The artwork and the copies of the records aren't counted.

**What earlier builds of the iPhone app stored with the web's downloads is untouched.** Nothing here looks at it. Deleting it is still the owner's choice (`downloads.md`).

**With ticket 10, which was merged meanwhile**: the next queued episode's stored copy can be open already when it is removed, and then may keep its space until that episode's turn. Native code now drops that file as the queue is sent again, which a removal causes. It is one line in `QueuePlayer.swift`, and only compiled.

**Found while building**

- With a test that failed first: **cancelling could start the download again**, if iOS gave up on it or the network returned while it was being removed. This was already there.
- Seen in review, and now with a Swift test: a download that finished while the records couldn't be read was thrown away.
- Seen in review, and now with Swift tests of `ReportWait`: if the app was suspended during the 5 s, the wait could end as soon as it came back, before iOS had reported. A download that came to have no task during the wait wasn't looked at again until the app was next opened.

The JavaScript for what is new was written after tests that failed. The tests of the list, cancelling, deleting and unsubscribing passed at once, as ticket 13 had built those. **The Swift wasn't written test first**: each try is a cloud build, so its code and tests were pushed together.

**The web build**: all 10 files are byte for byte those built from the integration branch (`dacd2a5`, with ticket 10), with and without a configuration.

**Not verified, and only a phone can show it**

- everything not ticked, and all that `downloads.md` lists under "Not known until a phone shows it"
- **a force-quit**: if iOS reports it, how soon, and whether it gives anything to go on from. **If it gives nothing, the download starts over.** That is a valid result, but isn't "kept what was fetched"
- how soon iOS deletes its own part of a cancelled download. The log's `bytes` doesn't include it
- a download that finishes after iOS itself has ended the app. A force-quit isn't the same, as it stops the download. There is no safe way to cause it, so it isn't in the steps below
- damaged records, a missing file and a removal cut short. These can't be caused on the phone, and only have tests on macOS
- a phone that really is full

**For the owner to try** (after ticket 13's steps, on a build with this ticket's work and Automatic Updates off; nothing here needs the phone locked):

1. Note TinCan's size in Settings → General → iPhone Storage. Download a long episode, and look at the Downloads screen while it runs and once it is done. It shows the progress, then the episode's size, and the space used goes up by that. Look at TinCan's size again: it has gone up by about as much, though iOS can take a while to show it.
2. Delete that download in TinCan. It goes from the list, the space used goes down, and its Downloaded badge goes. TinCan's size goes back down, perhaps after a while. Copy the playback log: `download removed` has `was=downloaded` and about the episode's size in `bytes`.
3. Start another long download, and cancel it part way, on the Downloads screen. It goes, and doesn't come back when TinCan is closed from the app switcher and opened again. Copy the log: `download removed` has `was=downloading`.
4. Start a long download. At about a third, close TinCan from the app switcher, wait about 10 s, and open it again. **Leave it open for at least 10 s.** The download goes on by itself, and then finishes. Note the percentage before closing it, and once it goes on. Copy the log: look for `download interrupted` (`kept`, and whether there is a `cancelled=0`), `download started` (`resuming`) and `download resumed` (`from`). It may start from nothing.
5. If there is a podcast that the owner doesn't mind unsubscribing from: **its place in each episode is lost, also on the web.** Download one of its episodes, then unsubscribe. The episode is gone from the Downloads screen.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Step 5 can be left out. **Never ask for TinCan to be deleted.** A copied log may hold more than is needed, so keep it out of the repo, and record only what it shows. Each is one try, so say so.

### 2026-11-29: after the review of the integration branch

`downloads.md` again has the notes on what earlier builds of the iPhone app stored, which the comment above points to. **Deleting it is still the owner's choice, and nothing has been deleted.**

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**None of this ticket's steps was tried on the phone.**

**Accepted without being tried:** all of it: the sizes shown, freeing space, cancelling, and carrying on after a force-quit. **Downloads from earlier builds haven't been deleted.** That is still for the owner to decide.
