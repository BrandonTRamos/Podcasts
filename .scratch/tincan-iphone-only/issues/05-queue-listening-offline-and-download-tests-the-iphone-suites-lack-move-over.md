# 05: Queue, listening, offline and download tests the iPhone suites lack move over

**What to build:** What the web-side queue, listening, offline, download and signing-back-in suites test of the screens and of syncing, and no iPhone suite tests yet, is tested over the iPhone app's stand-ins. Tests that need a second device get one from the fake backend. No production code changes, and nothing is deleted. (Spec: the table under "Every web-side test is one of three kinds", column "Moves"; stories 19, 20, 22, 39.)

**Blocked by:** 03

**Status:** ready-for-agent

**Read first:** the spec's "Testing Decisions"; ticket 03's pull request, for the shared helpers; `docs/adr/0001-most-recent-listening-change-wins.md`, which the two-device tests are about; the fake backend's "another device" in `src/test/fakes.ts`; the iPhone suite beside each suite below.

The tests to move, by the audit of 2026-12-06. Titles are shortened: find each by reading the suite.

- **Queue (10):** nothing queued; moves rather than queues twice; move up and down; the first can't move up; many moves into the same gap; a tap in the queue plays and takes it out; moves past an ended episode if it is queued; does not tell the player again; the queue on a second device; catches up after being in the background
- **Listening (10):** catches up after being in the background; mark played and unplayed; a change whose save failed; played, in progress and new; the four rules for "New"; the unplayed filter; all played
- **Offline (12):** the library as last seen; the offline notice, and its going; renews an expired session; asks to sign in again, then syncs; an episode ready after signing in again; one not downloaded shown as unavailable; offline changes survive a relaunch and sync; every offline change kept; other devices' changes shown; catching up on a network that only looks online; the two conflicts between devices
- **Downloads (3):** the badge in Latest; the badge in the queue; downloading from the episode's screen
- **Download management (1):** opens a downloaded episode's show notes, and comes back
- **Signing back in (1):** the speed chosen before signing out

- [ ] Each test above runs over `fakeIphoneServices` and asserts what it asserted before
- [ ] A test that opened a second web device makes the other device's change through the fake backend instead. What the first device then shows is asserted as before
- [ ] The iPhone suite that uses the web's player as its second device (the iPhone "finished" suite) no longer does
- [ ] The queue test that counts how often the player was told is rewritten to assert what the listener sees or hears, or is dropped with the reason given, as the spec's "good test" asks
- [ ] A moved test stays in its own suite. Suites are not merged or renamed
- [ ] The tests that die with the web's code, and those that repeat an iPhone test, are left exactly as they are. Tickets 09 and 12 remove them
- [ ] A test the audit called a repeat that turns out to have no iPhone test covering it is moved here too, and the pull request says which
- [ ] A test that fails once moved is a finding: its cause is fixed or reported in the pull request, and the test is not weakened
- [ ] No production code changes
- [ ] The pull request states the number of tests before and after, and accounts for any difference
- [ ] `npm run check` is green
