# 06: Audiobook isolation

**What to build:** Keep each listener's Audiobookshelf connection, cached shelf and book positions private, even for the same recording on a shared iPhone.

**Blocked by:** 04: Account switching

**Status:** ready-for-agent

**Spec stories:** 19, 20, 22, 23, 24, 25

- [ ] A different TinCan account cannot inherit a connection, credentials, catalog, artwork, stream or playback controls. Sign-out disconnects the shelf. Delayed renewals and playback callbacks cannot restore the previous session.
- [ ] Scope book state by authenticated account and recording. Two listeners can independently create and change positions and finished flags for the same recording. A known recording ID grants no access to another listener's state.
- [ ] Apply ADR 1 per listener and recording. Replay pending changes only under their original account. Reconnecting the same library restores that listener's synced position without affecting podcast state.
- [ ] Use the audiobook, book state and native playback tests to switch accounts on one device, replay a late save and reconnect. Verify both listeners' positions and shelf access with synthetic data. Keep Audiobookshelf permissions unchanged.
