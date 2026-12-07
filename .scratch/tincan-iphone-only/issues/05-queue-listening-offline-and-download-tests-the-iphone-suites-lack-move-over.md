# 05: Queue, listening, offline and download tests the iPhone suites lack move over

**What to build:** What the web-side queue, listening, offline, download and signing-back-in suites test of the screens and of syncing, and no iPhone suite tests yet, is tested over the iPhone app's stand-ins. Tests that need a second device get one from the fake backend. No production code changes, and nothing is deleted. (Spec: the table under "Every web-side test is one of three kinds", column "Moves"; stories 19, 20, 22, 39.)

**Blocked by:** 03

**Status:** done

**Read first:** the spec's "Testing Decisions"; ticket 03's pull request, for the shared helpers; `docs/adr/0001-most-recent-listening-change-wins.md`, which the two-device tests are about; the fake backend's "another device" in `src/test/fakes.ts`; the iPhone suite beside each suite below.

The tests to move, by the audit of 2026-12-06. Titles are shortened: find each by reading the suite.

- **Queue (10):** nothing queued; moves rather than queues twice; move up and down; the first can't move up; many moves into the same gap; a tap in the queue plays and takes it out; moves past an ended episode if it is queued; does not tell the player again; the queue on a second device; catches up after being in the background
- **Listening (10):** catches up after being in the background; mark played and unplayed; a change whose save failed; played, in progress and new; the four rules for "New"; the unplayed filter; all played
- **Offline (12):** the library as last seen; the offline notice, and its going; renews an expired session; asks to sign in again, then syncs; an episode ready after signing in again; one not downloaded shown as unavailable; offline changes survive a relaunch and sync; every offline change kept; other devices' changes shown; catching up on a network that only looks online; the two conflicts between devices
- **Downloads (3):** the badge in Latest; the badge in the queue; downloading from the episode's screen
- **Download management (1):** opens a downloaded episode's show notes, and comes back
- **Signing back in (1):** the speed chosen before signing out

- [x] Each test above runs over `fakeIphoneServices` and asserts what it asserted before (all but two, under Comments)
- [x] A test that opened a second web device makes the other device's change through the fake backend instead. What the first device then shows is asserted as before
- [x] The iPhone suite that uses the web's player as its second device (the iPhone "finished" suite) no longer does
- [x] The queue test that counts how often the player was told is rewritten to assert what the listener sees or hears, or is dropped with the reason given, as the spec's "good test" asks
- [x] A moved test stays in its own suite. Suites are not merged or renamed
- [x] The tests that die with the web's code, and those that repeat an iPhone test, are left exactly as they are. Tickets 09 and 12 remove them
- [x] A test the audit called a repeat that turns out to have no iPhone test covering it is moved here too, and the pull request says which (none came up: Offline's three repeats are covered by the iPhone downloads suite; the other suites' repeats are read pair by pair in ticket 09)
- [x] A test that fails once moved is a finding: its cause is fixed or reported in the pull request, and the test is not weakened
- [x] No production code changes
- [x] The pull request states the number of tests before and after, and accounts for any difference
- [x] `npm run check` is green

## Comments

- 35 of the 37 moved. Two did not: Queue's "does not tell it again when something else changes" counts how often the player is told, and nothing the listener sees or hears changes when native code is given the same queue again, so it was dropped from the move; what a stale queue could do is covered by the iPhone queue's "is not put back by a queue from before JavaScript knew". Offline's "has the episode that was playing ready after signing in again, and saves its place as soon as it plays on" fails once moved: the iPhone app sends the stored place on going to the background and once a minute, not as soon as it plays on. A difference of design, reported in the pull request, so the test stays on the web's build. Both web-side originals are left for ticket 09 or 12.
- Tests 1177 before and after: every move is in place, in its own suite.
- Code review fixes (pull request "01–06, 14: Code review fixes"): the suites' remaining repeats were read pair by pair, and those with no iPhone test covering all they assert moved in place. The pull request has a row for each.
  - Queue (10 moved): adds episodes to the end of the queue; shows which episodes in the show are queued; removes an episode; takes an episode off the queue when it is played from the show; tells it as episodes are added, reordered and removed; tells it of changes made on another device; gives all it takes to play each episode; tells it when where an episode starts from changes, here or on another device; shows changes made on another device while both are open; plays on into an episode queued on another device. What the player is told is now what native code holds (`native.audio.queue`), with `position` for `startAt`.
  - Listening (2 moved): opens a part-played episode at the saved position; starts a played episode from the beginning.
  - Downloads (1 moved): streams an episode whose download is unfinished.
  - Download management and Signing back in: none. Each of Download management's 23 has an iPhone test; Signing back in's 15 all die with the web's downloads and tabs. Offline's 3 were named in #124.
  - Finding, not moved: Listening "keeps an episode marked played on another device played when this one saves its position" fails on the iPhone build. The backend ends `{ positionSeconds: 0, played: true }`, not 600. Native code stores the place with the time it got there, so the pause sends 600 stamped before the other device's "Mark played", and by the ADR the whole older save loses. Played stays played, as the test's title asks, but the place is dropped. On a phone the place moves while playing, so a pause is most likely stamped as it happens, and only a place that stood still (a stall, say) would lose. Not checked on the phone. Left on the web build for the owner, with Offline's.
  - Tests 1177 before and after: moves in place.

- Owner decisions, 2026-12-07 (pull request "04, 05: Owner-accepted iPhone behaviour, tests moved"): both findings are accepted as iPhone behaviour. No app change. Both tests moved in place.
  - Offline "…saves its place as soon as it plays on", renamed "…saves its place once it plays on and the app goes to the background". The iPhone app sends the place on going to the background and once a minute, so the test sends the app to the background (`setIphoneVisibility`) before it checks for 101. The rest is unchanged. Checked: it fails without the background step, and if going to the background sends nothing.
  - Listening "keeps an episode marked played on another device played when this one saves its position": the other device's "Mark played" is now `saveOn(data.anotherDevice(), …)`. It asserts that the phone's 600 reached the backend, and that the backend keeps `{ positionSeconds: 0, played: true }`: the place is stamped when playback reached it, so the older save loses whole. Checked: it fails if the save is stamped when sent (600 kept), if the phone sends nothing, and if a later save could mark it unplayed.
  - Offline's `afterEach` now resets `document.visibilityState`, as Listening's does, so a test left in the background can't leave the next one there. The one test that reset it itself no longer does.
  - Tests 1177 before and after: moves in place.
