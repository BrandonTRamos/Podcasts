# 04: Account switching

**What to build:** Let a listener hand over an iPhone without exposing the previous session. Keep the same listener's offline library usable through a relaunch or temporary loss of connectivity.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 7, 8, 21, 22, 23, 24, 25

- [ ] Bind the local library, restored screens, device preferences, player, queue and pending podcast listening changes to the active TinCan account. Keep the existing navigation and settings defaults.
- [ ] Explicit sign-out stops playback, clears the local library, preferences and pending changes, and leaves synced data intact. Signing back in restores the listener's synced library. Tickets 05 and 06 cover downloaded audio and audiobook access.
- [ ] Retain the known listener's offline access and pending changes on session expiry. Reconnect and send changes only for the same account. Switching accounts after expiry must complete cleanup before displaying the next library.
- [ ] After sign-out, late observers, outstanding requests, stored native changes and lock-screen actions cannot restore old content or write into the next account. Interrupted cleanup resumes safely on relaunch.
- [ ] Keep unassigned legacy data inaccessible to a different listener and available for verified migration in ticket 08.
- [ ] Drive the existing session, offline and listening tests across two logins on one persistent fake device. Cover interruption, late callbacks, same-account renewal and a different login after expiry. Extend native stored-change tests where behavior changes.
