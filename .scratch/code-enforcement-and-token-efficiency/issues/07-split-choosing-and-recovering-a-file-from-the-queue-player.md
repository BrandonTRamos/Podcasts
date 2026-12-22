# 07: Split choosing and recovering a file from the queue player

**What to build:** The part of the queue player that finds and chooses an episode's file, and recovers from one that stops, is a module of its own that can be read alone. Listeners notice nothing.

**Blocked by:** 03

**Status:** ready-for-agent

**Spec stories:** 31, 32, 33, 37

[Spec](../spec.md)

- [ ] The queue player keeps its interface, and nothing else has to change to use it.
- [ ] The new module has a small interface. No private state was opened up to make the move.
- [ ] No behavior, bridge message, stored format or log line changes. A bug found on the way becomes a ticket.
- [ ] Existing Swift tests pass unedited, except for how the player is built if that must change. They pass on GitHub, as does the unsigned compile, with no new warning.
- [ ] The queue player's ceiling is lowered to its new size, and new files are under 800 lines.
- [ ] If part of it can't move without spreading shared state, it stays, and Comments say why.
