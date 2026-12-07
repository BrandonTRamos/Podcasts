# 09: Web-side tests that repeat an iPhone test go

**What to build:** Each test that checks through the web's player or downloads what an iPhone test already checks is deleted, with the iPhone test that covers it named. After this, every test still built the web's way is one that dies with the web's code. No production code changes. (Spec: the table under "Every web-side test is one of three kinds", column "Repeats an iPhone test"; stories 20, 21, 27, 39.)

**Blocked by:** 08

**Status:** done

**Read first:** the spec's "Testing Decisions"; the pull requests of tickets 04 and 05, which say which tests the audit called repeats were moved instead.

The repeats, by the audit of 2026-12-06, about 94 tests:

| Suite | Repeats | Mostly covered by |
| --- | --- | --- |
| Playback | 16 | iPhone playback, iPhone lock screen |
| Queue | 17 | iPhone queue |
| Listening | 11 | iPhone listening, iPhone playback |
| Download management | 23 | iPhone download management, iPhone downloads |
| Downloads | 9 | iPhone downloads |
| Last episode | 5 | iPhone playback |
| Background | 4 | iPhone playback, iPhone playback log |
| App | 4 | iPhone session |
| Offline | 3 | iPhone downloads |
| Preview playback | 2 | iPhone preview playback |

The audit read titles, and not every body, of the iPhone suites for finished episodes, listening, chapters and sign-in. So read both tests of each pair.

- [x] Each test deleted as a repeat is listed in the pull request beside the iPhone test that covers it
- [x] "Covers" means the iPhone test would fail for the same fault in the screens or in syncing. A test with the same title that asserts less does not cover it
- [x] A test with no iPhone test covering it is not deleted. It is moved onto `fakeIphoneServices`, as tickets 04 and 05 did, and the pull request says which
- [x] A suite left with no tests is deleted
- [x] The tests that die with the web's code are left as they are. Ticket 12 removes them with the code
- [x] No production code changes
- [x] The pull request states the number of tests before and after, and accounts for the difference
- [x] `npm run check` is green

## Comments

**2026-12-07, implemented (`ticket/09-web-side-tests-that-repeat-an-iphone-test-go`).** Each web-built test the audit called a repeat was read beside its iPhone counterpart. 68 were deleted, each with its covering iPhone test named in the pull request. 14 had no test that would fail for the same fault, so they moved in place onto `fakeIphoneServices`, and all pass:

- Playback (6): the seek bar's elapsed time, duration and range; keeping the speed for the next episode; a short press of a skip; remembering the chosen skips; replacing the current episode; loading from the tap until it moves.
- Listening (2): opening an episode where another device left it; moving a paused episode on to where another device got to. The other device is a second iPhone app over the fake backend's `anotherDevice()`.
- Download management (1): a deleted download stays deleted after a relaunch.
- Last episode (4): ready, paused, at the next launch; loading from Play until it moves; starting where the listener sought to before playing; forgotten on signing out.
- Background (1): the playback log says once that the screens were restored. The iPhone's log words it "screens restored as they were left".

Last episode "starts where the listener sought to before playing it" was listed as dying with the web's code (#125), but only its browser's early-seek part does. Its skip before Play had no iPhone test, so it moved, without the early-seek stand-in.

The App suite's four repeats already run on the iPhone build (ticket 02), so they no longer go through the web's player and are left alone. Tests: 1183 before, 1115 after.

**2026-12-07, code review fixes (`ticket/09-13-review-fixes`).** Two Background tests deleted here as repeats were restored onto `fakeIphoneServices`: "draws nothing of the position moving on, and catches up when shown again" and "still draws it pausing", under "while an episode plays with the app hidden". The named covers silenced native audio while hidden, so they never reached `stateWhileVisible`. It can matter on the iPhone: native code reports nothing to a page in the background, but answers each command with its state, so a command the hidden page sends (here a queue that another device changed) brings native code's newer position or pause. Both fail when `stateWhileVisible` breaks.
