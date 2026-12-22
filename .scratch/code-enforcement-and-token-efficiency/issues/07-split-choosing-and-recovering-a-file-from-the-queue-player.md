# 07: Split choosing and recovering a file from the queue player

**What to build:** The part of the queue player that finds and chooses an episode's file, and recovers from one that stops, is a module of its own that can be read alone. Listeners notice nothing.

**Blocked by:** 03

**Status:** ready-for-agent

**Spec stories:** 31, 32, 33, 37

[Spec](../spec.md)

- [ ] The queue player keeps its interface, and nothing else has to change to use it.
- [x] The new module has a small interface. No private state was opened up to make the move.
- [ ] No behavior, bridge message, stored format or log line changes. A bug found on the way becomes a ticket.
- [ ] Existing Swift tests pass unedited, except for how the player is built if that must change. They pass on GitHub, as does the unsigned compile, with no new warning.
- [x] The queue player's ceiling is lowered to its new size, and new files are under 800 lines.
- [x] If part of it can't move without spreading shared state, it stays, and Comments say why.

## Comments

**2026-12-22.** `RecordingFile.swift` has the file: choosing the copy or the stream, loading it, fetching the next one ahead, and what to do when one fails or stops. `QueuePlayer.swift` went from 1,881 lines to 1,683.

**What stays in the queue player, and why**
- Moving a file to the place and starting it (`move`, `putInPlace`, `startIfAble`, `stopFile`). They work on the place and on whether the episode is wanted, which the controls and interruptions change too.
- What follows from a failure (`fileFailed`): it changes what is wanted, stores the place, forgets interruptions and writes the log. The decision itself moved.
- Reading chapters, which is neither choosing nor recovering, and background time, which interruptions also need.

**For ticket 08**: a wait on the main queue (`after`) is now in both files. The queue player uses its own only for interruptions, so it can move with them.

The criteria on the interface, behavior and tests wait for the Swift tests and the unsigned compile on GitHub.
