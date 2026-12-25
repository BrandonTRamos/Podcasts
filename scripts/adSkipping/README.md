# TinCan episode worker

The Pop!_OS user timer runs every quarter hour. A missed run catches up after sleep or at the next user session. The worker reads the Library's existing Episode date index. It never refreshes feeds, queues episodes or writes Listening state.

## Verify locally

For the combined worker, delivery and native checks, see [Owner pilot verification](PILOT.md).

From the repo root with Node 22.18+, npm dependencies, FFmpeg with libmp3lame, curl 7.84+ and uv installed, run these commands.

```sh
npm test -- scripts/adSkipping amplify/preparedAudio
uv run scripts/adSkipping/test/local.py
systemd-analyze verify scripts/adSkipping/tincan-worker.{service,timer}
```

The second command runs the scheduled job against a loopback publisher, disposable Moto tables and versioned bucket, synthetic audio and recorded responses. It uses an isolated home and fixture credentials. The unit test installs into a temporary home. Neither command activates a timer or sends audio to OpenAI.

## Prepare a pilot installation

Use a stable, trusted checkout with `npm ci`. The timer runs code from that checkout. Use the owner's local ChatGPT login with a Codex app-server that supports GPT-6.3 Astra audio and isolated tools. Analysis sends approved audio to OpenAI. API-key login is rejected.

Use a dedicated AWS profile with these permissions in the same environment as prepared playback.

- Allow DynamoDB GetItem and ConditionCheckItem on the server gate for key `pilot`. Publication checks that the same owner is still enabled in the transaction that creates the ready row. Allow Query on the Episode index with partition key `listing` and sort key `publishedAt`, restricted by `dynamodb:LeadingKeys` to the pilot subject.
- Allow GetItem on the Episode and Podcast tables. The worker requests only the episode's Listener, listing, podcast ID, publication date and enclosure, plus the podcast's Listener. Their primary keys are IDs. The worker checks both owners using consistent reads. Grant no scans or Library writes.
- Use the prepared audio publisher permissions for that same subject. Allow S3 PutObject and GetObject under its prefix and DynamoDB GetItem and PutItem on its recording partition. No bucket listing, deletion or other Listener's prepared data is needed. Run `node --import tsx scripts/adSkipping/publisherPolicy.ts <bucket-arn> <recording-table-arn> <subject>` locally to print just these storage permissions for review. The output includes identifiers. Keep it private. The command makes no AWS requests.

Run `bash scripts/adSkipping/install.sh` to link the checkout and copy both user units. It leaves the timer stopped on a fresh installation. Create a private `~/.config/tincan/worker.env` with mode 0600. Substitute actual values locally, including an absolute PATH for the installed executables. Use the physical DynamoDB index name. The first five resource and identity variables match the playback deployment.

```ini
PATH=/absolute/node/bin:/absolute/codex/bin:/usr/local/bin:/usr/bin:/bin
AWS_PROFILE=tincan-worker
AWS_REGION=<region>
PREPARED_AUDIO_LISTENER_ID=<pilot Cognito sub>
AD_SKIPPING_GATE_TABLE=<gate>
PREPARED_AUDIO_TABLE=<recordings>
PREPARED_AUDIO_BUCKET=<bucket>
PLAYBACK_EPISODES_TABLE=<Episode>
PODCASTS_TABLE=<Podcast>
EPISODES_DATE_INDEX=<listing and publishedAt index>
ACTIVATED_AT=<UTC instant from date -u +%Y-%m-%dT%H:%M:%S.000Z>
APPROVED_SHOWS='{}'
CONCURRENCY=1
MAX_ATTEMPTS=3
DAILY_JOBS=24
DAILY_TURNS=160
```

Set the activation timestamp once when enabling the pilot. Keep it across restarts. Only dated releases from that instant through the start of each poll qualify. The local subject must match the enabled server gate.

All shows default to excluded. The Library has no reliable privacy classification. Adding a Podcast ID to `APPROVED_SHOWS` explicitly approves external analysis, including for private and paid shows. Use only IDs, never URLs. For example, `APPROVED_SHOWS='{"approved-id":"ordinary","tested-id":"curl"}'`. Select curl only for shows with evidence from prior download tests. A failed curl transfer or invalid recording falls back to ordinary HTTP retrieval. HTTP 429 waits for retry instead. Both paths require a public IPv4 destination and check each redirect. The worker accepts MP3, WAV and M4A recordings of any length. It checks the container and decodes the complete source before spending a model turn.

## Operate after pilot approval

```sh
systemctl --user daemon-reload
systemctl --user enable --now tincan-worker.timer
systemctl --user list-timers tincan-worker.timer
journalctl --user -u tincan-worker.service
```

### Recovery and usage

Run one installation under one Linux account. Keep the private SQLite journal in `~/.local/state/tincan/` on local disk. Overlapping runs share it by bucket, table and Listener. It stores episode and show IDs, checkpoints, lease tokens, times and counts. A poll overlaps the previous successful discovery by 24 hours. Changing the approved set starts a separate checkpoint from activation. The same episode still has only one job. Keep the journal across updates so expiry of the remote playback row cannot trigger another preparation.

Each claim lasts 30 minutes and renews during analysis and before publication. A restart removes abandoned media once its claim expires, even if the gate is off. It reconciles interrupted publications with the recording table before spending more capacity. A failed upload cannot grant playback. Unreferenced private objects expire under the bucket lifecycle.

The example limits above are the defaults. Use integer values in the environment file and let any active run finish before changing them.

- `CONCURRENCY` allows one to four simultaneous jobs. `MAX_ATTEMPTS` includes the first attempt. Failures wait 15 minutes, doubling up to 24 hours. Publisher HTTP 429 counts as a failed attempt for that episode without blocking other shows. Only a model provider limit pauses new jobs for an hour without charging the failure allowance. Daily usage still counts. New work precedes retries, then the oldest due retry goes first. Raise the attempt limit to retry exhausted jobs once due.
- `DAILY_JOBS` caps claimed attempts. `DAILY_TURNS` caps model turns, including overlapping clips and boundary checks. Reservations count even if the worker dies. Set either to zero to pause. Raise the cap or wait until midnight UTC to resume. A partially analyzed recording consumes an attempt and must restart, so allow enough turns for a full episode. A model rate or usage limit pauses new claims and turns for one hour.
- Journal output is aggregate JSON. `backlog` counts pending and retryable jobs for approved shows. Processing, ready, exhausted and expired counts are separate. `jobsToday` and `turnsToday` cover the Listener. `paused` includes `throttled`. Each run reports publications, failures, retries, elapsed milliseconds, clip minutes including overlap, bytes of published recordings and available token counts (null if unavailable). Identical recordings can share stored bytes.
- `boundaries` sums completed analyses, including those whose publication later failed. `candidates` counts only spots that survive first-pass reconciliation and filtering. The remaining counts cover focused rechecks, confirmed spots before joining, final skips and rejection reasons. `unsafeStart` and `unsafeEnd` count missing safe transitions independently, so one break can increment both. The worker logs only counts, without cue text, timestamps or recording identifiers.

To stop, disable the server gate and run `systemctl --user disable --now tincan-worker.timer`. The worker rechecks the gate before sending each clip and before publication. A clip already sent cannot be recalled. For local configuration changes, let an active run finish before restarting the timer.

### Conservative skip boundaries

The worker requires one matching ad in each focused listen. An adjacent detection may touch the initial estimate, but overlapping evidence inside the focused read vetoes the skip. Both passes must agree on the category, reach 0.90 confidence and place each complete edge within two seconds. Protected audio stays audible.

If an edge has no usable pause, the worker can leave part of the ad audible and cut at an isolated pause farther inside the confirmed span. Both estimates can err in the same direction, so fallback cuts must lie at least two seconds inside both estimates. The worker uses the nearest eligible pause within four seconds or 20% of the confirmed span, whichever is smaller. This fallback requires at least 120 ms below −46 dBFS with activity on both sides. Cuts keep at least 50 ms of quiet on each side. Competing nearby pauses, a continuous music bed or an unguarded edge can leave the whole break audible. `inwardSkips` counts final skips that used this fallback on either edge.

### One-time correction of an empty skip manifest

The scheduled worker never corrects a ready episode. An operator can add one immutable correction for an approved episode after deploying the playback resolver that supports corrections. Keep the original ready row, audio and worker journal intact.

1. Confirm the enabled pilot owner, Episode ownership and show approval. Use the worker's storage, current Episode ownership lookup and live eligibility check with [createPreparedAudio](../../amplify/preparedAudio/audio.ts).
2. Read the original ready row and verify its unexpired object version, digest and duration against the exact audio being reviewed. A fresh enclosure download can contain different ads. Review every proposed break on the stored audio. Stop if the original already contains intervals or no breaks are confirmed.
3. Call the internal method once with the original identity, reviewed analysis version and confirmed source-second intervals.

```ts
await audio.correct(owner, episodeId, {
  ...original.manifest, objectVersion: original.objectVersion,
  analysisVersion, intervals,
})
```

The gated write creates a separate record with the original expiry. Duplicate and conflicting writes fail. If acknowledgement is uncertain, check a fresh grant before taking further action. Verify the new logical recording ID and intervals, unchanged digest and object version, and renewal of both pins. Keep signed URLs and identifiers private.

New grants use the correction when available. Original streams and interrupted downloads retain their original pins. Completed downloads keep their stored manifests. Verify with a newly loaded online stream and keep existing downloads intact. If the correction cannot be read or validated, a fresh grant uses the original empty result and a corrected pin cannot renew. Both grants require the original recording and live authorization.
