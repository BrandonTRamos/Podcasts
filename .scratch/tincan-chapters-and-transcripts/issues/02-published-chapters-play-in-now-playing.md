# 02: Published chapters play in now playing

**What to build:** An episode whose feed points to a chapters file shows those chapters in now playing: in the chapter's title bar, the previous and next buttons, and the marks on the seek bar. They are used before show-notes chapters. An episode without them, or whose file can't be fetched or read, behaves exactly as now. (Spec: "Fetching a file for the client", "Reading published chapters", "The client's boundary", "Which chapters are used"; stories 1, 2, 4 to 8, 38 to 40.)

**Blocked by:** 01

**Status:** ready-for-agent

**Read first:** the spec's Implementation Decisions; how feed search is built, as the nearest query (its function, handler, schema entry and tests); the feed fetch, for the promises the shared fetch repeats; the chapters module and its tests. The file's format is at https://github.com/Podcastindex-org/podcast-namespace.

- [ ] A new query, for the signed-in owner only, takes an episode's ID and answers with its published chapters: found, none or unavailable. It answers none without fetching when the episode has no chapters address, or no longer exists
- [ ] A shared fetch does the fetching: `http` and `https` only, 10 seconds at most, a size limit given by the caller. It refuses a file whose stated length is over the limit, and stops reading one that runs past it. It never throws, and nothing it returns holds the address. Ticket 06 uses it too
- [ ] The chapters file is limited to 1 MB
- [ ] A chapter is kept if its start is a number of seconds, zero or more. One flagged as not for the table of contents is dropped. They are put in order of start, and of two with one start the first is kept. Fewer than two left is none
- [ ] A chapter's picture and link are returned only if absolute `http` or `https`. A chapter with a bad one keeps its place
- [ ] The chapters address appears in no log line, thrown error or answer, with a token in it, whether the file is found, missing, too large, too slow or not readable. The secrecy tests cover it
- [ ] The new function is in the backend, may reach the data API, and is covered by the alerts and the Node version rule without being named in either
- [ ] The data API has a call for an episode's published chapters. It throws when the backend can't be reached, and when the backend answers unavailable
- [ ] What it finds, and "none", are remembered in memory for the session, for the last 50 episodes asked about. A failure isn't. Signing out forgets them. Nothing is written to device storage
- [ ] Now playing uses published chapters when there are two or more inside the file's length, and show-notes chapters otherwise. Neither waits for the other: what has answered is shown, and published chapters take over when they arrive
- [ ] A chapter with no title is called "Chapter N"
- [ ] Offline, and when the chapters call fails, show-notes chapters show as they do today
- [ ] The fake data API can hold published chapters for an episode, fail, and say how often it was asked. Tests drive the whole app over it, and the handlers over the fake store with HTTP faked
- [ ] The existing chapters tests pass with no assertion changed
- [ ] The parser is run once over real chapters files from at least three public feeds, and the pull request says what was found. No file is committed
- [ ] `CONTEXT.md` gains **Chapter**, **Published chapters** and **Show-notes chapters**, as the spec's "Language" has them
- [ ] `npm run check` is green
