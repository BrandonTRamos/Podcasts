# 01: Tooling changes skip the Mac, and the graph skips tickets

**What to build:** A pull request that changes only agent instructions, lint configuration, the graph's setup or client tests starts no Mac job and no TestFlight build. Graph queries spend their budget on code and not on finished specs. Agents have a few short rules for reading.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 23, 24, 25, 40

[Spec](../spec.md)

- [ ] The filter of iPhone build inputs leaves out `AGENTS.md`, the lint configuration, the graph's ignore file, the Graphify setup script, and client tests with the fakes and fixtures only they use.
- [ ] Its tests cover each of those, and show that `package.json`, the lockfile, a native test, a client source file, and a client test changed together with one still count.
- [ ] The graph ignores `.scratch/`. After an update no node comes from it, and the query "queue advance" with a budget of 600 lists only code or current docs. Record both under Comments.
- [ ] `AGENTS.md` says to search first, read a range of a large file, see a diff's `--stat` before the diff, and not read again what is in context. This adds no more than about 60 words.
- [ ] This ticket's own pull request skips both Mac jobs.
