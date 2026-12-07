# 03: Feature suites that play or download run on the iPhone app's stand-ins

**What to build:** The feature suites that press play or download an episode on the way to what they test build the app the way the iPhone app is built, and say what they expect of playback in the stand-in bridge's terms. No production code changes. This ticket also leaves the shared helpers that tickets 04 and 05 use to drive playback and downloads. (Spec: "Rules for the move"; stories 19, 20, 22, 36, 39.)

**Blocked by:** 02

**Status:** ready-for-agent

**Read first:** the spec's "Testing Decisions"; ticket 02's pull request, for how a moved suite looks; `src/test/fakeNativeAudio.ts` and `src/test/fakeNativeDownloads.ts`; `src/IphonePlayback.test.tsx`, `src/IphoneDownloads.test.tsx` and `src/IphonePreviewPlayback.test.tsx`, which already have helpers for loading, playing to a place and failing.

The suites, by the audit of 2026-12-06: chapter links and pictures, episode search, feed refresh, in progress, published chapters, recently added, settings, show notes, transcript, unsubscribe. About 140 tests: most need only the build line, about 21 need their playback assertions reworded, and 5 need real rework.

- [ ] Each of those suites builds the app with `fakeIphoneServices`, apart from the two tests named below
- [ ] An assertion about the audio element (its source, its time, whether it is paused, how often it loaded) becomes the same assertion about what the stand-in native audio has loaded and where it is
- [ ] The helpers that load an episode's length, play to a place, fail a file and store a download are shared, in the test support, and not written again in each suite. The helpers the iPhone suites already have are used or moved there, not copied
- [ ] The five that need real rework are reworked, and the pull request says how each was:
  - Chapter links and pictures: the chapter's picture on the lock screen, which read the browser's media controls
  - Recently added, show notes and transcript: the three that download with the web's downloads and expect a stored copy's address
  - Unsubscribe: the one that relies on the app moving on through the queue, which native code does on the phone
- [ ] The settings tests that copy the playback log expect what the iPhone's log holds
- [ ] The two show notes tests of a browser ignoring an early seek stay where they are, on the web's way of building the app. Ticket 12 deletes them
- [ ] Every other test asserts what it asserted before
- [ ] A test that fails once moved is a finding: its cause is fixed or reported in the pull request, and the test is not weakened
- [ ] No production code changes
- [ ] The pull request states the number of tests before and after, which are the same
- [ ] `npm run check` is green
