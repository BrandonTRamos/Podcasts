# 03: Private listening state

**What to build:** Let two listeners play the same episode at different positions, maintain different queues and unsubscribe independently while keeping each listener's own devices in sync.

**Blocked by:** 01: Private podcast libraries

**Status:** ready-for-agent

**Spec stories:** 15, 16, 17, 22, 24

- [ ] Restrict listening state to the account that owns the subscription. Apply this to creation, conditional saves, conflict responses, reads, deletes and live changes. Reject attempts to save against a foreign or mismatched podcast and episode.
- [ ] Recently Added, In Progress, queue order, played flags and positions reflect only the signed-in listener, including after a relaunch or changes from a second device.
- [ ] Apply ADR 1 within each account. A newer rewind wins over a delayed offline change from the same listener. Another listener's changes never participate in that comparison.
- [ ] Unsubscribe removes only the caller's subscription, episodes, queue entries and listening state. Repeating the operation or supplying a foreign identifier cannot affect the other library.
- [ ] Extend app and handler tests with two listeners following the same show. Give them distinct positions and queues, replay delayed saves, unsubscribe one and verify the other's saved episodes, state and playback still work.
