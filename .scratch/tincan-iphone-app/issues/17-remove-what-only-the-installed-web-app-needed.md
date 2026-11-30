# 17: Remove what only the installed web app needed

**What to build:** The web app stops carrying what existed only for the installed web app on iPhone, now that the iPhone app has replaced it. The web app on a desktop works exactly as before. (Spec: Order of work, step 9; stories 73, 74.)

**Blocked by:** 16

**Status:** done

**Read first:** `src/player.ts`, whose comments give the reasons for its iOS workarounds; the README on playing in the background and on offline launch; and ticket 16's results.

- [x] The web's player loses the workarounds that exist only for iOS: the fresh load after a long pause in the background, the wait for a file iOS paused while loading, the try at playing while hidden, the load at launch held to metadata. **Only the wait and the try went. By the next criterion, the fresh load and the load held to metadata stay: see Comments**
- [x] A workaround is removed only when no desktop browser needs it; where that is not known, it stays, and the reason is written beside it
- [x] The pieces that exist only for adding TinCan to an iPhone home screen are removed
- [x] Playback-log lines that only described iOS's handling of a web page are removed
- [x] Kept, because the desktop uses them: the service worker and offline launch, the web's downloads, the fallback for blocked hosts, the keyboard and media-key controls
- [x] Tests for removed behaviour are removed with it; every other test asserts what it asserted before
- [x] The README says that listening on the iPhone is through the iPhone app, and no longer describes installing the web app there
- [x] The pull request lists what was removed and what was kept, with the reason for each
- [x] The pull request says what to check in a desktop browser after the deploy: an episode streams, the queue advances, a download plays offline. The owner does that after merging, so it doesn't hold up `done`. If something fails, it becomes a new ticket
- [x] `npm run check` is green

## Comments

### 2026-11-29: what was removed, and what stays

Ticket 16 was accepted without being run, so **there were no results from it to go by**. Each piece was judged by what desktop browsers do, from the source of WebKit, Chromium and Firefox (their main branches, read that day). **Nothing was tried in a desktop browser.**

**Removed**

- **The wait for a file iOS paused while loading, and the try at playing while hidden** (`player.ts`). Such a pause is now an ordinary one.
  - Safari: the rule that pauses as the app goes to the background is only added by WebKit's iOS code (`MediaSessionManagerIOS.mm`). The shared code starts with no such rules. Only the files named here were read. When a Mac sleeps, WebKit pauses what is meant to be playing and plays it again by itself on waking (`processSystemWillSleep`, `processSystemDidWake`).
  - Chrome: it looks as if a hidden tab could pause a file before Chrome knows that it has sound. It doesn't, as its player still counts as paused until the file can play, and that pause is then passed over (`PauseVideoIfNeeded`). By the time an unmuted file plays, Chrome knows that it has sound.
  - Firefox: suspending a page's media fires no `pause` event (`SuspendOrResumeElement`).
- **Three tags**: `apple-mobile-web-app-capable`, `-title` and `-status-bar-style`. The manifest has the same name and display, and `mobile-web-app-capable` stays. The last one is only for the iPhone's status bar.
- **In the playback log**: `session=` on each line and the `session changed` line. They were for iOS's interruptions. Chrome and Firefox have no audio session, and WebKit leaves its `state` off by default (`DOMAudioSessionFullEnabled`), so Safari on a Mac could only say `unknown`. The screens' line now says `screens restored`, and no longer that iOS closed the last run, as a desktop browser can close a hidden page too. The iPhone app's line is the same as before.

**Kept, as a desktop browser needs it or that isn't known.** Except for the last group, the reason is beside each.

- **The fresh load after a long pause in the background.** WebKit lets go of what a paused file holds while its page is hidden, and that isn't only for iOS (`preferredBufferingPolicy`; `HAVE_AVPLAYER_RESOURCE_CONSERVATION_LEVEL` is on for all its Apple platforms but Mac Catalyst). Whether playing such a file on can go nowhere on a Mac isn't known.
- **The load at launch held to metadata.** It isn't only for iOS. Without it, a desktop browser could fetch much of the stream at every launch. Loading nothing would make a desktop slower to start the last episode.
- **`apple-touch-icon`.** Safari on a Mac is reported to use it in Favorites, though Apple's pages that were found don't say so: https://forums.macrumors.com/threads/safari-favorite-favicons.2484103/
- **Telling Safari that the app plays media** (`claimPlaybackAudioSession`). Safari on a Mac has that API too, and whether the media keys need it isn't known.
- **Not only for iOS, or not this ticket's**: the manifest, its icons and `mobile-web-app-capable` (desktop browsers install from them), the check for a stuck file, the tries at a failed one, the kept place and screens, `nobody asked` pauses in the log, and all that the "Kept" criterion above lists. The touch code and the CSS for a phone are also used by the iPhone app.

**Tests**: 17 went with what they tested, 15 for the wait and 2 for the audio session. Two are new, and both failed first: a file paused while it loads stays paused, and the page has none of the three tags. **These existing tests changed too:**

- The screens' line has its new text.
- Two checks in `installable.test.ts` for removed tags have gone.
- `clientBuilds.test.ts` looks for `mobile-web-app-capable`, where it looked for the Apple one.
- Three calls in the log's tests no longer give an audio session. What they check is the same.

**The builds**, compared with `45794a4`, without a configuration: the iPhone app's page is the same. The web app's page has lost the three tags and gained a comment. Both lists of files are the same, but for the hashes in names. Both scripts have changed, as the iPhone app's also has the web's player and log in it, which it doesn't use. `npm run check` passes (903 tests).

**If the iPhone app fails before it is fixed**, the web app still opens on an iPhone. But there, an episode that iOS pauses while it loads now stays paused until play is pressed. Undoing this ticket's pull request brings that back.
