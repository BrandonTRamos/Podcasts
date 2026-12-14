# 03: Private listening state

**What to build:** Let two listeners play the same episode at different positions, maintain different queues and unsubscribe independently while keeping each listener's own devices in sync.

**Blocked by:** 01: Private podcast libraries

**Status:** done

**Spec stories:** 15, 16, 17, 22, 24

- [x] Restrict listening state to the account that owns the subscription. Apply this to creation, conditional saves, conflict responses, reads, deletes and live changes. Reject attempts to save against a foreign or mismatched podcast and episode.
- [x] Recently Added, In Progress, queue order, played flags and positions reflect only the signed-in listener, including after a relaunch or changes from a second device.
- [x] Apply ADR 1 within each account. A newer rewind wins over a delayed offline change from the same listener. Another listener's changes never participate in that comparison.
- [x] Unsubscribe removes only the caller's subscription, episodes, queue entries and listening state. Repeating the operation or supplying a foreign identifier cannot affect the other library.
- [x] Extend app and handler tests with two listeners following the same show. Give them distinct positions and queues, replay delayed saves, unsubscribe one and verify the other's saved episodes, state and playback still work.

## Comments

### Agreed test seams from the spec and ticket, before implementation

- Exercise the AppSync save and unsubscribe handlers over one fake feed store and fixture HTTP. Check both libraries after saves, conflicts, retries and deletion. This covers handler decisions but cannot prove AppSync enforcement.
- Drive the full iPhone app with Testing Library and the service assembly. Check queues, Recently Added, In Progress, playback and relaunch against two libraries. Exercise the production data service at its AppSync boundary for save results. Shared-phone cleanup belongs to 04.
- Inspect local synthesis for model access and live filters. Real signed-in API and device checks, including legacy migration, belong to 08 and 09.

### Implementation and migration

- `EpisodeState.id` stays the episode ID. The generated model permits reads and live events by Cognito `sub` only. Clients now use the authenticated `saveEpisodeState` mutation. It checks both sides of the subscription, conditionally updates by listener, podcast and device time, and returns only a verified winner. IAM writes select the full model for live delivery.
- Both unsubscribe sweeps filter child records by listener and podcast. A first save that lands after the sweep checks the subscription again and conditionally removes its own orphaned insert. A missing or foreign podcast is a successful no-op. As before, a failed final sweep is logged after the podcast is gone.
- **08** should preserve IDs, `podcastId`, position, played, queue order, `addedAt`, `changedAt` and `updatedAt`. Only assign an unowned state to the verified original listener after matching its ID to an episode and checking that both episode and podcast belong to that listener and agree on the podcast ID. Leave missing, conflicting or ambiguous references untouched and report them. Preserve absent change times so the first change wins. Use canonical UTC milliseconds for device times. Never replace newer owned state on a rerun.
- **08 and 09** should check direct model writes from an older client are denied and exercise filtered reads, live create/update/delete and stale saves with two signed-in accounts. No deployment, migration, Apple changes or invitations here.

### Verification

- Red then green for foreign unsubscribe, mismatched children, initial and conditional saves, conflict privacy, device timestamps and an insert landing after unsubscribe. The full app test uses one backend with two listeners, different queues, Recently Added, In Progress, a delayed replay and playback after relaunch.
- Node 24 clean install, lint, typecheck, iPhone client build and local CDK synthesis passed. The initial unrestricted test run had 12 timeouts and a subsequent UI failure during concurrent runs. All 1,088 tests in 79 files passed with five workers. No native code changed.
- Checked synthesized get/list and all three live filters against the signed sub, direct user-pool write denial, and both conditional GraphQL operations against the generated schema. These local checks do not prove deployed isolation. Status applies to the integration run until merged into main.
