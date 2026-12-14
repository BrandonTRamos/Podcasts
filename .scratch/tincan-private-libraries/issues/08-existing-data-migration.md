# 08: Existing data migration

**What to build:** Carry the original listener's library into their existing account where possible and verify the upgrade on a test backend. New listeners must start empty, regardless of who signs in first.

**Blocked by:** 02: Feed and episode isolation, 03: Private listening state, 05: Download isolation, 06: Audiobook isolation

**Status:** ready-for-agent

**Spec stories:** 1, 2, 3, 4, 5, 8, 22

- [ ] Verify the target environment and original account before assigning any legacy data. If ownership cannot be established, stop assignment and report the gap. Never use the first login to determine ownership.
- [ ] Preserve subscriptions, private feeds, categories, favorites, order, episodes including older saved items, queue, listening state, book positions and valid pending requests. Retain relationships, identifiers and change times where possible.
- [ ] Adopt legacy local data only for the verified original listener. Check downloads, preferences, restored playback and pending offline changes across the upgrade. No other account can see or replay them.
- [ ] Use synthetic legacy records and two authenticated accounts on a test backend. Sign in as the second account first. Check the original login before and after migration, rerun the migration and confirm no duplication, reassignment or overwrite of newer changes.
- [ ] Provide a concise procedure for applying and verifying the migration, including how to handle writes from an older build during the transition. Verify that legacy clients cannot bypass account isolation.
- [ ] Compare what carried over with the starting library and report gaps without exposing private data. Do not deliberately reset the library or add a separate backup step. Keep test execution separate from production rollout.
