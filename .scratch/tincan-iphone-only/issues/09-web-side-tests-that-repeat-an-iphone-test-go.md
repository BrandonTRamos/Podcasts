# 09: Web-side tests that repeat an iPhone test go

**What to build:** Each test that checks through the web's player or downloads what an iPhone test already checks is deleted, with the iPhone test that covers it named. After this, every test still built the web's way is one that dies with the web's code. No production code changes. (Spec: the table under "Every web-side test is one of three kinds", column "Repeats an iPhone test"; stories 20, 21, 27, 39.)

**Blocked by:** 08

**Status:** ready-for-agent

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

- [ ] Each test deleted as a repeat is listed in the pull request beside the iPhone test that covers it
- [ ] "Covers" means the iPhone test would fail for the same fault in the screens or in syncing. A test with the same title that asserts less does not cover it
- [ ] A test with no iPhone test covering it is not deleted. It is moved onto `fakeIphoneServices`, as tickets 04 and 05 did, and the pull request says which
- [ ] A suite left with no tests is deleted
- [ ] The tests that die with the web's code are left as they are. Ticket 12 removes them with the code
- [ ] No production code changes
- [ ] The pull request states the number of tests before and after, and accounts for the difference
- [ ] `npm run check` is green
