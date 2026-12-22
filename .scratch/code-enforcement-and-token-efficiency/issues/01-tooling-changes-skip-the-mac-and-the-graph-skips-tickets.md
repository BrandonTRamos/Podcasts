# 01: Tooling changes skip the Mac, and the graph skips tickets

**What to build:** A pull request that changes only agent instructions, lint configuration, the graph's setup or client tests starts no Mac job and no TestFlight build. Graph queries spend their budget on code and not on finished specs. Agents have a few short rules for reading.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 23, 24, 25, 40

[Spec](../spec.md)

- [x] The filter of iPhone build inputs leaves out `AGENTS.md`, the lint configuration, the graph's ignore file, the Graphify setup script, and client tests with the fakes and fixtures only they use.
- [x] Its tests cover each of those, and show that `package.json`, the lockfile, a native test, a client source file, and a client test changed together with one still count.
- [x] The graph ignores `.scratch/`. After an update no node comes from it, and the query "queue advance" with a budget of 600 lists only code or current docs. Record both under Comments.
- [x] `AGENTS.md` says to search first, read a range of a large file, see a diff's `--stat` before the diff, and not read again what is in context. This adds no more than about 60 words.
- [x] This ticket's own pull request skips both Mac jobs.

## Comments

**2026-12-22, the graph.** With `.graphifyignore`, `graphify update .` dropped 772 nodes from 145 files, leaving 6,331. None has a source in `.scratch/` (7 of the 18 results came from there before). `graphify query "queue advance" --budget 600` now lists 22 nodes: 16 from `QueuePlayer.swift`, 2 from `src/test/fakes.ts`, and one each from `UpcomingQueue.swift`, `listening.ts`, `StreamingSmartSpeedPipelineTests.swift` and `iphone-release.yml`.

**2026-12-22, client tests.** The filter leaves out `src/**/*.test.ts(x)` and all of `src/test/`. One file there has a user that isn't a test: `src/lookAtTheScreens.ts`, for `npm run dev`. It is in no build, which `scripts/iphone/clientBuilds.test.ts` checks. `amplify/test/` still counts, as the spec names only the client's. The size check's files are ticket 03's to add.

**2026-12-22, this pull request (#246).** [Its iPhone run](https://github.com/BrandonTRamos/Podcasts/actions/runs/51086750935) skipped "Compile (unsigned)" and "Swift tests". The Linux web build still ran and passed.
