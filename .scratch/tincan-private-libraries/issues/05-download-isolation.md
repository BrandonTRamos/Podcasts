# 05: Download isolation

**What to build:** Keep downloads playable offline for the same listener and remove them on explicit sign-out, including transfers that were running in the background.

**Blocked by:** 04: Account switching

**Status:** done

**Spec stories:** 4, 21, 23, 25

- [x] Only the active listener can list, play, manage or remove their downloaded episodes. Download badges, artwork, automatic queue advancement and restored playback respect the same boundary.
- [x] Explicit sign-out cancels transfers, clears completed and partial files and removes their records. A late completion cannot recreate a previous listener's download. Restarting during cleanup cannot expose files to the next login.
- [x] Session expiry and an offline relaunch preserve downloads and playback for the same listener. A different login after expiry cannot use the previous local copy, even when following the same show.
- [x] Preserve existing files for verified adoption during the upgrade in ticket 08. Upgrading alone must not trigger sign-out cleanup.
- [x] Replace the app test expecting downloads to survive explicit sign-out. Retain offline expiry coverage and test two accounts, delayed background completion and interrupted cleanup through the app and Swift download store.

## Comments

- 2026-12-14. Agreed boundaries from Testing Decisions 1. Drive the full app across logins and launches on the persistent fake iPhone to check what can be listed, played, resumed or removed, including delayed reports and failed cleanup. This cannot prove iOS file deletion. Drive the Swift download store with real temporary files to check ownership, legacy preservation, retries, artwork and late background completions. This cannot prove URLSession delivery or lock-screen behavior on a phone.
- Tests reproduced transfers surviving sign-out, a deferred start reaching a new login and a completed download missing on same-listener reauthentication. Replaced the old sign-out and delayed unsubscribe expectations. Cleanup now runs inside ticket 04’s keychain gate and retries across launches. The player, queue and lock-screen artwork resolve copies from the active library.
- For 08, preserve the unassigned native folder and account for untagged background tasks before verified adoption. See [download storage and migration](../../../docs/iphone/downloads.md#what-is-kept-on-the-phone). No existing listener data was accessed or migrated.
- On integration base `03d7b8d`, lint, client and backend typechecks, iPhone build and Capacitor sync, Swift parsing and `git diff --check` passed. All 1,072 tests in 75 files passed with five workers and a 20-second timeout after the first run encountered timeouts and outdated expectations.
- Swift 6.2 on Linux passed 52 download store, report wait and waiting event tests, including three new file and transfer tests. The temporary harness used FoundationNetworking and an MP3 extension in place of Apple type lookup. The downloader also typechecked with stand-ins for unavailable Apple APIs. Xcode, actual background delivery, lock-screen playback and device storage reclamation remain unverified. No production or Apple changes.
