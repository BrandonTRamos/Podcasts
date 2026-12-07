# 02: Suites that neither play nor download run on the iPhone app's stand-ins

**What to build:** The tests of screens that have nothing to do with playback or downloads build the app the way the iPhone app is built: its real player, downloads, sign-in and log, over the stand-in native bridge. No production code changes. This is the first batch of the move, and it settles how a moved suite looks. (Spec: "One seam" and "Rules for the move"; stories 19, 20, 22, 36, 38, 39.)

**Blocked by:** 01

**Status:** ready-for-agent

**Read first:** the spec's "Testing Decisions"; `src/test/fakes.ts` (its last fifty lines are the two ways of building the app); `src/test/fakeNativeBridge.ts`; `src/IphonePlayback.test.tsx`, as prior art for a suite on the stand-ins.

The suites, by the audit of 2026-12-06: categories, favorites, library, library order, OPML import, podcast preview, pull to refresh, search, show description, app, splash, configuring Amplify. About 150 tests. The audit judged all of them to need only the line that builds the app changed. It ran nothing, so expect a few to need more.

- [ ] Each of those suites builds the app with `fakeIphoneServices`, and none of them names the web's way of building it or any web stand-in (the fake audio element, media controls, file storage or network)
- [ ] Every test asserts what it asserted before. Only how the app is built changes
- [ ] The two podcast preview tests that hide and show the app do so through the stand-in bridge, as the iPhone suites do
- [ ] Tests that need no services are left as they are
- [ ] The drag tests in favorites and library order still pass, still driven by the mouse. Ticket 06 changes that
- [ ] A test that fails once moved is a finding: its cause is fixed or reported in the pull request, and the test is not weakened
- [ ] If a suite turns out to play or download after all, it is left for ticket 03, and the pull request says so
- [ ] No production code changes
- [ ] The pull request states the number of tests before and after, which are the same
- [ ] `npm run check` is green
