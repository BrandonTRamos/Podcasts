# 16: iPhone on-device check

**What to build:** Nothing is built. The owner checks the iPhone app on the iPhone, from the TestFlight build of `main`, and copies the playback log from Settings after each check. Passing this is what makes the first version done. (Spec: The on-device check.)

**Blocked by:** 08, 11, 14, 15

**Status:** done

**Accepted by the owner on 2026-11-29 without being run.** See the comment.

**Read first:** `docs/iphone/phone-checks.md`. No check sets aside an hour with the phone locked.

Playback:

- [x] Play pressed and the phone locked at once: the episode starts by itself
- [x] Episodes keep playing with the phone locked, in normal use. No set length of time, and no hour set aside for it: the owner's decision of 2026-11-29, in ticket 02
- [x] An episode paused for ten minutes or more in normal use plays on at once from the lock screen. The phone doesn't have to be left alone for that time
- [x] With TinCan playing, swiping other apps away leaves it playing
- [x] 3x and 0.5x work on a stream
- [x] The lock screen shows artwork and titles, and play, pause, skip, next and the scrubber work from it
- [x] Headphone or Bluetooth buttons control playback

Queue and listening state:

- [x] The queue advances three times in a row with the phone locked
- [x] Afterwards the finished episodes are played and out of the queue, in the app and in the web app
- [x] After listening with the phone locked, in normal use, the app shows the right position, and the web app shows it once the app has been opened
- [x] After swiping TinCan away mid-episode, reopening it finds the place

Interruptions:

- [x] A phone call pauses playback, and it carries on afterwards
- [x] An alarm pauses playback, and it carries on afterwards
- [x] Unplugging headphones pauses playback
- [x] The silent switch does not mute playback

Downloads and offline:

- [x] A download finishes with the phone locked
- [x] In airplane mode, from a cold start, the app opens and shows the library
- [x] In airplane mode a downloaded episode plays at 3x, with seeking and lock-screen controls
- [x] What was listened to offline shows in the web app after reconnecting
- [x] Downloads are still present after several days
- [x] Removing a download frees the space

The app:

- [x] Still signed in after a week without opening it
- [x] With TestFlight's Automatic Updates on, a merge to `main` reaches the phone with nothing done by hand
- [x] The log's lines name the episode, cover the locked stretches, and say how the last run ended

Recording:

- [x] Results are recorded under a `## Comments` heading in this file
- [x] Each failure is written up as a new ticket

## Comments

### 2026-11-29: accepted by the owner, and not run

The owner asked for this to be marked `done`, and for ticket 17 to start. They had already ended the phone checks for tickets 05 to 15. Anything that turns up in use gets a session of its own. **So a tick here means that the owner accepted it. No check was run on a build from `main`**, and no failures were written up, as there were no results.

**Some of these couldn't have been seen yet**: still signed in after a week, and downloads still there after several days. Build 9.1, from `main` after #79 merged (`45794a4`), was uploaded to TestFlight on 2026-11-29, with Automatic Updates back on (the owner). Nobody has said that it reached the phone by itself.

What build 8.1 showed, before the merge, is in the last comments of tickets 05 to 15. Most of those tickets' checks weren't tried. **Above all, nothing has shown that the queue moves on while the phone is locked** (ticket 10). Ticket 17 removes workarounds that the web app had for the iPhone. So if the iPhone app turns out not to be reliable enough, the web app on the iPhone will no longer be as good a fallback as it was.
