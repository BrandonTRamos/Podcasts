# 04: Playback tests the iPhone suites lack move over

**What to build:** What the web-side playback suites test of the screens, and no iPhone suite tests yet, is tested over the iPhone app's stand-ins. After this, nothing about the player's screens is covered only through the web's player. No production code changes, and nothing is deleted. (Spec: the table under "Every web-side test is one of three kinds", column "Moves"; stories 19, 20, 22, 39.)

**Blocked by:** 03

**Status:** done

**Read first:** the spec's "Testing Decisions"; ticket 03's pull request, for the shared helpers; the iPhone suite beside each suite below.

The tests to move, by the audit of 2026-12-06. Titles are shortened: find each by reading the suite.

- **Playback (11):** the speed shown with its slider hidden; the slider's range and step; the exact 0.05 step; resetting the speed; the skip dialog opened from the long-press menu; cancelling it leaves the skip; the mini player on every screen; now playing's controls, and closing it; pausing from a list; moving on to the next one started; the failure message with the app still usable
- **Last episode (2):** shows where it will start; not made ready after unsubscribing
- **Chapters (11):** stepping between chapters, the marks on the seek bar, and the chapter list. The five tests of chapter parsing use no services and stay as they are
- **Preview playback (7):** the title, play circle and now playing; a tap on the title pauses and resumes; the Play button and timestamps; nothing of a preview episode is stored; stored records ignore a preview; a preview while offline; subscribing while one plays
- **Background (4):** opens on the screen the listener was on; opens on now playing; opens on Latest once closed in plain sight; opens on Latest if the kept screen makes no sense

- [x] Each test above runs over `fakeIphoneServices` and asserts what it asserted before
- [x] Where a test above is only partly about shared behaviour, the shared part moves and the web-only part stays behind for ticket 12. The pull request lists these
- [x] A moved test stays in its own suite. Suites are not merged or renamed
- [x] The tests that die with the web's code, and those that repeat an iPhone test, are left exactly as they are, on the web's way of building the app. Tickets 09 and 12 remove them
- [x] A test the audit called a repeat that turns out to have no iPhone test covering it is moved here too, and the pull request says which
- [x] A test that fails once moved is a finding: its cause is fixed or reported in the pull request, and the test is not weakened
- [x] No production code changes
- [x] The pull request states the number of tests before and after, which are the same
- [x] `npm run check` is green

## Comments

- Code review fixes (pull request "01–06, 14: Code review fixes"): one more move, and one moved test made to drive the iPhone as the others do.
  - Moved: Playback "asks how far skip back moves when it is held, without skipping". The iPhone test named for it holds Skip forward only.
  - Preview playback "never calls saveEpisodeState…" now goes to the background with `setIphoneVisibility` and relaunches over `native.endApp()`, not a raw `visibilitychange` and a fresh bridge.
  - Tests 1177 before and after: moves in place.
- Owner decision, 2026-12-07 (pull request "04, 05: Owner-accepted iPhone behaviour, tests moved"): the iPhone behaviour is accepted for a last episode whose file fails at launch, before it is played. The mini player shows "Couldn’t load this episode…" and has no Play button; the listener retries by tapping the episode in a list. No app change.
  - Moved in place: LastEpisode "shows no failure, and saves nothing, if its file fails to load before it is played; it loads again when played", renamed "shows that its file failed, if it fails to load before it is played, and saves nothing; tapped in a list, it loads again and plays". It asserts the alert, no Play button, nothing saved, and that the tap plays it from 12:30 with the alert gone. Native code reloads a failed file when asked to play it, so the JavaScript side sends `play`, not a second `load`; the test doesn't count loads.
  - Checked: it fails if the failure isn't shown, and if playing a failed episode does nothing.
  - Tests 1177 before and after: a move in place.
