# 05: Download isolation

**What to build:** Keep downloads playable offline for the same listener and remove them on explicit sign-out, including transfers that were running in the background.

**Blocked by:** 04: Account switching

**Status:** ready-for-agent

**Spec stories:** 4, 21, 23, 25

- [ ] Only the active listener can list, play, manage or remove their downloaded episodes. Download badges, artwork, automatic queue advancement and restored playback respect the same boundary.
- [ ] Explicit sign-out cancels transfers, clears completed and partial files and removes their records. A late completion cannot recreate a previous listener's download. Restarting during cleanup cannot expose files to the next login.
- [ ] Session expiry and an offline relaunch preserve downloads and playback for the same listener. A different login after expiry cannot use the previous local copy, even when following the same show.
- [ ] Preserve existing files for verified adoption during the upgrade in ticket 08. Upgrading alone must not trigger sign-out cleanup.
- [ ] Replace the app test expecting downloads to survive explicit sign-out. Retain offline expiry coverage and test two accounts, delayed background completion and interrupted cleanup through the app and Swift download store.
