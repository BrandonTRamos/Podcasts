# 08: Split interruptions and the stored place from the queue player

**What to build:** Interruptions, a lost output, and keeping the place are separate from the queue player, which is left with controls and the queue. Listeners notice nothing.

**Blocked by:** 07

**Status:** ready-for-agent

**Spec stories:** 31, 32, 33, 37

[Spec](../spec.md)

- [ ] The criteria of 07 on interface, private state, behavior and tests hold here too.
- [ ] Native code still never waits for JavaScript (ADR 2).
- [ ] The queue player's entry in the size list is gone if it fits in 800 lines, or lowered if not, with the reason under Comments.
- [ ] The iPhone docs say where each responsibility now lives.
