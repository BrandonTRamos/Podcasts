# 01: Leftovers and sure duplicate tests go

**What to build:** Nothing the owner can see. The app stops doing at every launch what it finished long ago, and tests that repeat another test are reduced to one. This needs no decision about the web app, so it comes first. (Spec: "Leftovers that go whatever else happens" and "Duplicate tests removed, whatever else happens"; stories 24, 27, 38.)

**Blocked by:** None (can start immediately)

**Status:** done

**Read first:** the spec's "Implementation Decisions" and "Testing Decisions"; `docs/iphone/README.md` and `docs/iphone/capacitor-and-swift.md`, as this touches Swift.

Lines and titles below are from the audit of 2026-12-06. Find each by its title, and read both tests before deleting one.

- [x] Swift no longer removes ticket 02's audio test files at launch, or the record file that builds before ticket 06 left. Nothing else in Swift changes
- [x] The client no longer forgets ticket 02's audio test keys in web storage
- [x] The fake backend's two preview methods that no test calls are gone (`failPreviews`, `repairPreviews`)
- [x] These client tests are deleted, and the pull request names the test that covers each:
  - iPhone playback: "is skipped to the next one queued, keeping the place" (inside the iPhone queue's own test of the same)
  - Search: "opens a subscribed result's podcast" (the podcast preview suite opens one)
  - Show notes: "says so when the episode has no show notes" (a later test in the same suite)
  - Library order: "opens the podcast on a short press, as before" (the library suite)
  - Feed refresh: "shows new episodes as the hourly refresh finds them" (the library suite, and the next test in feed refresh)
  - Show description: the cached podcast stored before descriptions existed
- [x] The subscribe button's states (Subscribe, Subscribing…, Subscribed) are tested once, not three times across search and podcast preview
- [x] These backend tests are deleted or trimmed, and the pull request names what covers each:
  - Podcast descriptions: the cases that repeat feed ingest and the chapters-and-transcripts suite
  - Published chapters: the shared file-fetch cases that the transcript suite also runs
  - The test of the test set-up itself
- [x] A test is deleted only when the one that covers it can be named. One that can't be stays, and the pull request says so
- [x] No other test changes. The pull request states the number of tests before and after
- [x] `npm run check` is green, and so are the pull request's compile and Swift test jobs (the Swift jobs run on the pull request: Linux can't build Swift)

## Comments

Done on `ticket/01-leftovers-and-sure-duplicate-tests-go`. Tests 1208 → 1193: 6 client and 9 backend tests deleted, each with its covering test named in the pull request.

Kept, as no other test covers them:

- Backend set-up: "refuses outbound HTTP that a test has not faked". With the refusal replaced by an answer, it was the only one of the 320 backend tests to fail. Its sibling, "lets a test fake outbound HTTP", went: every handler test that fakes a feed covers it.
- Podcast descriptions: "stores null when the feed has no description". Feed ingest never asserts a stored null description.
- Published chapters: the 1 MB limit cases, since the limit is the chapters' own. Only the timeout, unreachable, error and http-only cases were the transcript suite's.
- Subscribe button: the full sequence stays in Search's "adds the podcast to the library, the same as subscribing by URL". The chart test lost its Subscribing… and Subscribed checks. Podcast preview's "subscribing directly from an unsubscribed card…" keeps its Subscribed check before leaving Search, as "stays Subscribed after returning" needs it.
