# TinCan episode worker

The Pop!_OS user timer runs every quarter hour. A missed run catches up after sleep or at the next user session. The worker reads the Library's existing Episode date index. It never refreshes feeds, queues episodes or writes Listening state.

## Verify locally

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

- Allow DynamoDB GetItem on the server gate for key `pilot`. Allow Query on the Episode index with partition key `listing` and sort key `publishedAt`, restricted by `dynamodb:LeadingKeys` to the pilot subject.
- Allow GetItem on the Episode and Podcast tables. The worker requests only the episode's Listener, listing, podcast ID, publication date and enclosure, plus the podcast's Listener. Their primary keys are IDs. The worker checks both owners using consistent reads. Grant no scans or Library writes.
- Use the prepared audio publisher permissions for that same subject. Allow S3 PutObject and GetObject under its prefix and DynamoDB GetItem and PutItem on its recording partition. No bucket listing, deletion or other Listener's prepared data is needed.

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
```

Set the activation timestamp once when enabling the pilot. Keep it across restarts. Only dated releases from that instant through the start of each poll qualify. The local subject must match the enabled server gate.

All shows default to excluded. The Library has no reliable privacy classification. Adding a Podcast ID to `APPROVED_SHOWS` explicitly approves external analysis, including for private and paid shows. Use only IDs, never URLs. For example, `APPROVED_SHOWS='{"approved-id":"ordinary","tested-id":"curl"}'`. Select curl only for shows with evidence from prior download tests. A failed curl transfer or invalid recording falls back to ordinary HTTP retrieval. Both paths require a public IPv4 destination and check each redirect. Every playable recording goes through analysis regardless of length.

## Operate after pilot approval

```sh
systemctl --user daemon-reload
systemctl --user enable --now tincan-worker.timer
systemctl --user list-timers tincan-worker.timer
journalctl --user -u tincan-worker.service
```

The journal reports published and failed counts. A failed episode remains unavailable. Subsequent polls skip existing recording rows and can retry failures. Durable checkpoints, leases, usage limits and handling of expired rows are ticket 11.

To stop, disable the server gate and run `systemctl --user disable --now tincan-worker.timer`. The worker rechecks the gate before sending each clip and before publication. A clip already sent cannot be recalled. For local configuration changes, let an active run finish before restarting the timer.
