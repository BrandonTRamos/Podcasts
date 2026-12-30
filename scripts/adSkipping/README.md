# TinCan episode worker

Production uses the existing hourly and manual feed refresher with the [EC2 favorites worker](cloud/README.md). It processes the configured Listener’s new public favorites and individual requests for verified public episodes. Leave both local timers disabled during cloud operation.

For local fallback the Pop!_OS user timers support hourly favorites or a fixed list every quarter hour. Use only one. A missed run catches up after sleep or at the next user session. The worker reads the Library's existing Episode date index. It never refreshes feeds, queues episodes or writes Listening state.

For each new approved recording the worker removes qualifying ads **before publication**. It writes the playable audio and a timing map to the Listener's private S3 prefix. The ready row in DynamoDB identifies the recording and the map by checksum. A version 2 playback grant carries the verified map and an empty list of playback skips. The iPhone uses that map for resume positions, chapters, transcript cues and show-note links.

## Verify locally

For the combined worker, delivery and native checks, see [Owner pilot verification](PILOT.md).

Use the [repo Node version](../../.nvmrc), npm dependencies, FFmpeg with libmp3lame, FFprobe, curl 7.84+ and uv. Run from the repo root.

```sh
npm --silent test -- scripts/adSkipping amplify/preparedAudio
uv run scripts/adSkipping/test/local.py
uv run amplify/preparedAudio/test/local.py
systemd-analyze verify scripts/adSkipping/tincan-worker.{service,timer}
```

The worker suite uses a loopback publisher, disposable Moto tables and versioned bucket, synthetic audio, recorded responses, an isolated home and fixture credentials. The storage suite checks delivery against local S3 and DynamoDB stand-ins. The install test uses a temporary home. These commands never activate a timer or send audio to OpenAI.

For per-request HTTP logs, prefix either `uv run` command with `TINCAN_TEST_HTTP=1`. Warnings, test failures and counts always print.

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
CLIP_CONCURRENCY=6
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

- `CLIP_CONCURRENCY` sets the total number of clip workers (1–16, default 6). All episodes and overlapping polls sharing the journal use this one limit. Set it to 1 for sequential analysis. Each worker owns one Codex app-server connection and starts a fresh isolated GPT-6.3 Astra thread at Medium reasoning effort for every clip attempt. The worker verifies the session before downloading audio.
- Each episode uses one download and one analysis decode. Workers take the next eight-minute window as they finish, advancing by 440 seconds for a 40-second overlap. They encode from the same PCM file and reconcile validated responses in source order. The renderer still reads the original full-quality recording and verifies the edit separately.
- A transient transport or provider failure retries only that clip on a new connection, at most twice. The first delay is 0.5–1.5 seconds and the second is 1–3 seconds. Every attempt rechecks approval, lease and usage. Completed clips stay in memory for these retries. Incomplete or invalid responses, cancellation and exhausted retries stop analysis before publication. A later queue attempt starts fresh.
- A provider limit immediately pauses new jobs and model turns for an hour across polls. After cooldown the worker uses half the prior clip capacity, rounded down with a minimum of one. Each successfully analyzed and published episode restores one slot up to the configured limit. Repeated errors during the same pause do not halve capacity again.
- `CONCURRENCY` allows one to four simultaneous episode jobs. `MAX_ATTEMPTS` includes the first attempt. Failures wait 15 minutes, doubling up to 24 hours. Publisher HTTP 429 counts as a failed attempt for that episode without blocking other shows. Only a model provider limit pauses new jobs for an hour without charging the failure allowance. Daily usage still counts. New work precedes retries, then the oldest due retry goes first. Raise the attempt limit to retry exhausted jobs once due.
- `DAILY_JOBS` caps claimed attempts. `DAILY_TURNS` caps model turns, one per attempt at an overlapping analysis window. Reservations count even if the worker dies. Set either to zero to pause. Raise the cap or wait until midnight UTC to resume. A partially analyzed recording consumes an attempt and must restart, so allow enough turns for a full episode. A model rate or usage limit pauses new claims and turns for one hour.
- Journal output is aggregate JSON. `backlog` counts pending and retryable jobs for approved shows. Processing, ready, exhausted and expired counts are separate. `jobsToday` and `turnsToday` cover the Listener. `paused` includes `throttled`. Each run reports publications, failures, retries, elapsed milliseconds, clip minutes including overlap, bytes of published recordings and available token counts (null if unavailable). Identical recordings can share stored bytes.
- `clipConcurrency` reports the configured ceiling and `clipCapacity` reports the adaptive ceiling. While `throttled` is true no new turns may start. `clipRetries` counts short retries within an episode and `retries` counts retried episode jobs.
- `boundaries` counts completed analyses, including those whose publication later failed. `candidates` counts complete ad detections before the confidence threshold, including duplicates from overlapping windows. `skips` counts final intervals. The worker logs only counts, without cue text, timestamps or recording identifiers.

To stop, disable the server gate and run `systemctl --user disable --now tincan-worker.timer`. The worker rechecks the gate before sending each clip and before publication. A clip already sent cannot be recalled. For local configuration changes, let an active run finish before restarting the timer.

### Skip selection

Version `astra-6.3-v8` asks Astra for one continuous interval and one confidence score per whole paid spot or standalone sponsor read. Include the ad's own disclaimers, fine print, required terms, safety and legal notices, intervening copy and closing call to action. Flag clipped edges even in the middle of a disclosure. Leave standalone legal disclosures, editorial clips, news, jokes, reviews, interviews, house mentions, ambiguous endorsements and promotions intertwined with commentary audible.

The worker uses every complete ad scoring at least 0.90 on the first pass, even over continuous speech or music. There is no second listen or silence check. Confidence is a model estimate. Incorrect classifications or timestamps can skip speech. Undo Skip and manual replay use the intact recording.

The worker validates every window and converts clip times to source seconds. For an ad split across windows, the worker ignores fragments below 0.90 and editorial labels. It joins qualifying fragments when they unambiguously span the full overlap and supply both outer edges. The labels can differ between paid spot and sponsor read. The resulting confidence is the lowest score among the joined fragments.

Only the final window ends at the verified recording duration. Astra should report a complete closing ad even when its own music fades at the last sample, and omit uncertain or genuinely truncated endings. If Astra still reports `continuesAfter` exactly at that boundary, the worker accepts the observed span only at 0.90 or higher with one unambiguous start inside the window or established by stitching, after source time zero, and no overlapping editorial label. It never rounds a short prediction up to the end. Position alone cannot qualify an ad. Preserve show outros, credits, music, previews and discussion.

An unresolved fragment cannot create a skip. If any qualifying fragment remains unresolved and no qualifying ad is complete, analysis fails to avoid publishing a misleading empty result. Detections exclusively below 0.90 can yield an empty result. Missing coverage or malformed predictions always fail the analysis.

A lower score, partial detection or editorial label in another window cannot veto a complete qualifying ad. Join overlapping and touching qualifying ads. Also join consecutive qualifying ads across at most two source seconds, repeating until the group ends. Any first-pass editorial label intersecting the open gap protects the entire gap, even across analysis windows. It cannot shorten an ad. A label that only touches a gap edge leaves the join intact.

### Rendering and playback

The [renderer](render.ts) verifies the source digest against the analyzed recording. Both analysis and editing use the same continuous sample clock. A separate decoder streams fixed-format PCM into the editor so changes in channel count or rate partway through a recording cannot reset the cut positions. A mono intro followed by a stereo show retains both channels. Unsupported layouts are rejected before a model turn.

The worker rounds each boundary inward to a whole frame, joins the retained sections and rewrites embedded chapter times. Chapters entirely inside a removed break disappear. Edited WAV sources without chapters stay PCM WAV. Other edits use constant-rate MP3 with a gapless header at 32, 44.1 or 48 kHz. The target bitrate uses the source rate when available, with a floor of 96 kbps for mono and 160 kbps for stereo and a ceiling of 320 kbps. A verified zero-cut result retains the exact original bytes, including metadata.

For a supported MP3 longer than 90 seconds, publication builds the packet index from the **delivered bytes**. The grant checks the index against the object's checksum, size and version. Native playback uses these offsets for deep seeks in the edited file. They contain no ad locations.

The worker checks the output's channel count and sample rate, then decodes it fully on the same clock used by the detector. It checks FFmpeg’s error messages as well as its exit status. Some builds can stop at a corrupt packet and report success after decoding only the prefix. An empty edit, unsupported layout, failed decode, duration discrepancy over 1 ms or failed verification of either S3 object prevents publication. The normal retry budget applies. The renderer removes temporary media on exit and the queue reclaims abandoned work after a crash.

Deploy the compatible playback resolver and native player before updating the timer checkout. The worker leaves ready records and existing downloads untouched. With **Automatically skip ads** enabled, a new stream or download can select a prepared recording. A missing grant falls back to the publisher. An existing usable download takes priority. The player keeps its selection even if the worker completes a new edit while the episode plays.

Choose **Play Original** in the episode's **…** menu while online to restart at the publisher. This bypasses downloaded and prepared audio. Publisher ads can vary between requests, so the original may differ from the worker's source. A shortened file cannot restore deleted samples offline.

## Legacy version 1 recordings

The following procedures apply only to unedited recordings with playback-time skips. The updated worker publishes version 2 recordings and never applies a correction to an existing row. Version 1 pins and downloads keep their original behavior. On Astra v1–v6 recordings, the native player groups nearby qualifying intervals without editorial gap labels. Astra v7 and later recordings already carry the final groups.

### Exact stream seeks

Version 1 publication counts complete MPEG-1 Layer III frames in the original MP3 for recordings over 90 seconds. It stores an optional packet index outside the manifest and binds its checksum to the recording digest, object version and byte length. Unresolved frame boundaries, inconsistent packet counts or more than 16,384 offsets leave the normal playback path intact. Only authenticated grants with skip intervals include offsets. Estimated positions remain ineligible for automatic cuts.

For an existing recording, build the index from its pinned object version only. Check the digest, length and every offset against FFprobe. Add only the missing index under a conditional write checking the live gate, episode owner, ready row, original manifest, object version and expiry. Do not replace the recording, revise any analysis or reset the worker journal. Check fresh and renewed grants against the same pin.

### One-time correction of an empty skip manifest

The scheduled worker never corrects a ready episode. An operator can add one immutable correction for an approved episode after deploying the playback resolver that supports corrections. Keep the original ready row, audio and worker journal intact.

1. Confirm the enabled pilot owner, Episode ownership and show approval. Use the worker's storage, current Episode ownership lookup and live eligibility check with [createPreparedAudio](../../amplify/preparedAudio/audio.ts).
2. Read the original ready row and verify its unexpired object version, digest and duration against the exact audio being reviewed. A fresh enclosure download can contain different ads. Use [selectIntervals](candidates.ts) with the verified duration and the complete source-relative candidate list for those same bytes, including all editorial labels. Removing those labels can join ads across known speech. Stop if the original already contains intervals or no breaks qualify.
3. Call the internal method once with the original identity, reviewed analysis version and confirmed source-second intervals.

```ts
await audio.correct(owner, episodeId, {
  ...original.manifest, objectVersion: original.objectVersion,
  analysisVersion, intervals,
})
```

The gated write creates a separate record with the original expiry. Duplicate and conflicting writes fail. If acknowledgement is uncertain, check a fresh grant before taking further action. Verify the new logical recording ID and intervals, unchanged digest and object version, and renewal of both pins. Keep signed URLs and identifiers private.

New grants use the correction when available. Original streams and interrupted downloads retain their original pins. Completed downloads keep their stored manifests. Verify with a newly loaded online stream and keep existing downloads intact. If the correction cannot be read or validated, a fresh grant uses the original empty result and a corrected pin cannot renew. Both grants require the original recording and live authorization.

### Extend existing v5 spots

After deploying the playback resolver with `extendSpots`, an operator can issue one v6 revision for an approved episode with existing v5 skips. The scheduled worker leaves ready episodes alone. The v5–v6 procedure below preserves individual detection edges for the stored pin. Updated players group gaps of at most two seconds on both versions. Neither version records editorial barriers. Do not use this legacy revision procedure to protect a known short editorial gap.

1. Confirm pilot eligibility, ownership and show approval as above. Obtain the current `astra-6.3-v5` grant, including its logical recording ID (which may already be a correction). Verify the unexpired object version, digest and duration against the exact stored recording. Keep the existing object and ready row in place.
2. Review only qualifying v6 candidates that overlap a v5 skip. Keep the old skip unchanged if no candidate matches or the difference is just timing jitter. Verify every added range belongs to the same commercial. Never bridge a gap based on distance or add a standalone spot to an existing episode.
3. Union the verified extensions with **all** v5 intervals in source seconds. Merge overlapping or touching intervals and keep every remaining gap. Compare the result against v5 and confirm each intended change. Stop if no spot expands.
4. Submit the ordered, disjoint intervals once with the existing grant identity. The revision cannot be amended. Duplicate and conflicting writes fail.

```ts
await audio.extendSpots(owner, episodeId, {
  ...v5Grant, analysisVersion: 'astra-6.3-v6', intervals,
})
```

Verify a fresh grant returns the new pin and intervals with the same digest and object version. Check that the original and any previous correction still renew with their own intervals. Existing downloads keep their manifests. No audio upload is required.

## One episode on the owner’s Linux host

The preprocess-podcast skill selects a release and calls the [one-episode helper](oneEpisode/).
Install a reviewed revision with `bash scripts/adSkipping/oneEpisode/install.sh`.
Repeat after helper updates. The installed files stay independent of branch changes.

On a new host the first run creates a blank, private
`~/.config/tincan/one-episode/settings.json` and stops. Fill in the account number,
absolute path to the pinned worker checkout (`worker`), executable search path
(`path`), and deployment values from the owner’s environment. Keep mode 0600.
The worker symlink must resolve to that checkout. The fixed-list `tincan-worker.timer`
must be disabled and inactive, its service stopped, and `worker.env` absent.
Run the installer again. Installation does not start a worker or change the gate.

Keep AWS credentials in the local AWS CLI profile, outside the settings file.
The helper checks the account and owner gate and passes temporary credentials
to the pinned worker process. Use the skill for queue checks and locking.
Run `python3 -B scripts/adSkipping/oneEpisode/test_helper.py` for offline checks.

## Hourly favorites on the owner’s Linux host (fallback)

Enable only with owner approval to send audio from **public favorites** to
OpenAI. Use the one-episode installation above with a pinned worker that
supports `FAVORITE_SHOW` and `FAVORITE_FEED_SHA256`. The installer copies
the favorites units without enabling them. The parent needs permission to
scan the Podcast table for the owner's favorites, titles and feed addresses.

The hourly launcher excludes private and unverified feeds. It rejects
credentialed URLs, query strings, common private-feed markers and sensitive
titles locally. For remaining candidates it searches Apple Podcasts with
title words and compares the returned feed addresses locally. Only an exact
match qualifies. A public show with a separate subscriber feed keeps the
subscriber feed out of the worker. A public feed absent from the search
results is also skipped. Directory outages count as errors and the next poll
tries again. Neither feed addresses nor titles go in logs or the snapshot.

```sh
systemctl --user daemon-reload
systemctl --user start tincan-favorites.service
journalctl --user -u tincan-favorites.service -n 5
systemctl --user enable --now tincan-favorites.timer
systemctl --user list-timers tincan-favorites.timer
```

The first run sets the publication cutoff. Each check starts at minute 17,
after the scheduled feed refresh. Newly added favorites start at the previous
check. Removed shows drop out on the next check. The worker also rechecks
favorite status and the verified feed address before downloading, sending
audio and publishing. Keep the private
`favorites.json` beside the queue across upgrades.

The launcher shares the manual helper's lock and processes shows sequentially
with separate temporary credentials. The existing journal, retry limits and
daily worker budgets apply across shows. Logs report aggregate counts only.
Stop future checks with `systemctl --user disable --now tincan-favorites.timer`.
Let any running service finish before updating the installation.
