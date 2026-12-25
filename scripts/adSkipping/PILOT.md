# Owner pilot verification

**Hold daily use.** The reference recordings pass local checks. Physical playback, real-show accuracy, capacity and production authorization remain unverified. Release with the gate off and the timer stopped. Only the scoped owner check below calls for temporary activation. Other Listeners stay on ordinary playback.

## Reproduce from the repository root

Use the [worker prerequisites](README.md#verify-locally), FFmpeg with Flite, and a clean `npm ci`. The loopback harness creates an isolated home and temporary tables and bucket. Never give it live inputs. The following commands run without a timer, model login or deployment.

```sh
npm run check
uv run scripts/adSkipping/test/local.py
uv run amplify/preparedAudio/test/local.py
```

On a Mac with Xcode 27 run the unsigned [AppTests scheme](../../docs/iphone/capacitor-and-swift.md#swift-unit-tests) from the **same commit**. Check that both `testPilot` cases actually ran and that the full suite passed.

```sh
xcodebuild test -project ios/App/App.xcodeproj -scheme AppTests -destination 'platform=macOS'
```

The [schedule suite](test/schedule.ts) discovers releases from the date index, downloads a synthetic publisher's bytes, replays one analysis reply per recording, selects qualifying intervals and publishes to versioned Moto S3 and DynamoDB. The playback resolver reads the episode owner and live fixture gate. Two signed 206 responses per take must match the version, byte ranges, entire MP3 and digest. This tests the application decision with synthetic AppSync identities. Moto does not prove AWS IAM or Cognito enforcement.

The [shared inputs](test/pilot/) are the handoff across operating systems. The suite compares each returned manifest to its JSON file, replacing only the random storage version with a fixture name and omitting the temporary URL and expiry. The native [pipeline tests](../../ios/App/AppTests/StreamingSmartSpeedPipelineTests.swift) decode the same manifest and MP3 through scripted 206 responses, verify the assembled file in the real download store and reopen the Library without network access. They compare playback with skipping on against independently authored windows of the uncut decoder output for each source. The sink captures PCM before the speaker. A separate mismatched transfer must fail even when the file size and duration match.

### Listening key

Both files are 18 s, mono, 44.1 kHz, 144,657 bytes. Listen once with skipping off to learn the synthetic voice, intentional pauses and quiet background tones. [generate.py](test/pilot/generate.py) documents the lines and authoring process. Regeneration is optional and encoder versions can change the bytes. Never regenerate expected results as part of a test.

| Source time | spots.mp3 | Expected with skipping on |
| --- | --- | --- |
| 0–2 s | Red offer | Start with Alpha |
| 2–5 s | Alpha, criticism of Orbit | Entire review |
| 5–8 s | Same host reads Blue offer | One cut to Bravo |
| 8–11 s | Bravo, repeated test | Entire sentence |
| 11–15 s | Green then Gold offers | One cut to Charlie |
| 15–18 s | Charlie, ending | Entire ending |
| 0–18 s | review.mp3, Delta through Foxtrot | All words including the brand comparisons |

The scripted Green and Gold offers share an edge at 13 seconds. They produce one skip. A [separate rendering test](boundaries.test.ts) checks that even a 100 ms silent gap between spots survives.

The shared manifests now expect `astra-6.3-v6` with the same audio and intervals. Run `npm test -- scripts/adSkipping` with Flite for the additional scripted case. The ad starts at 430 s, spans the 440–480 s overlap during its terms and ends after the closing offer at 490 s. The next ten seconds contain a standalone disclosure and a below-threshold read. Both must play unchanged before the next ad at 500 s.

### Reference result on Linux, 2026-12-25 (`astra-6.3-v5`)

| Measure | Observed scope |
| --- | --- |
| Missed ads | 0 of 4 scripted spots, three breaks. No independent model accuracy estimate. |
| Editorial loss | 0 missing, repeated or altered samples in the 396,900 retained frames and 793,800 control frames. |
| Timing | 0 frames of error against the authored windows at 44.1 kHz. The unedited source timeline remains 18 s. |
| Buffering | All four loopback ranges arrived. Device startup delay, underruns, gaps, clicks and clipped syllables remain unmeasured. |
| Processing time | 883 ms across two scheduled polls in one local run, including recorded replies. No live inference or queue delay measurement. |
| Usage | Two jobs, 0.6 source minutes, 0.6 clip minutes, two replay turns, 289,314 published bytes. Live tokens, cost and throughput unknown. |

The loopback test renders the granted intervals with FFmpeg. A temporary Linux Swift check also exercised the range reader, delayed transfers, cold restore and native ad reader with 256, 1,152, 4,096 and 11,025 frame reads. It used Swift Crypto, Linux file metadata, FFmpeg decoding and in-memory PCM instead of Apple frameworks. Treat Mac CI and physical listening as separate evidence. Existing unit and integration cases cover opening and closing boundaries, stalled preparation, effects, rate changes, both queues, Undo and interruptions.

## Before a phone session

The owner chose post-release listening on 2026-12-24. The [phone checks](../../docs/iphone/phone-checks.md) require a deployed schema for this change. A ticket build could request fields missing from production. Track physical evidence in the [separate follow-up](../../.scratch/podcast-ad-skipping-post-release/issues/01-owner-iphone-listening.md). The synthetic listening key above applies only to the reference recordings.

1. Confirm production deployed the merged `main` revision with the pilot disabled. Verify the corresponding TestFlight build number, owner access and installed version before testing. Keep the existing login and app data. Never sign out, switch accounts, reinstall or remove existing downloads for this check.
2. Match the deployment reader, gate and worker to the verified owner subject. Obtain explicit owner approval for sending each show's audio to OpenAI before adding its ID to [APPROVED_SHOWS](README.md#prepare-a-pilot-installation). Leave all other shows excluded. Do not involve another Listener's Library.
3. Enable the gate only for the owner session. Leave the timer stopped. Use a single worker poll (`systemctl --user start tincan-worker.service`) for eligible new releases from the approved shows. Confirm that access is restricted to the owner. Choose a prepared episode without an existing download. If a case requires an unavailable recording, leave it open.

### Listening session and evidence

Follow [owner guidance](../../docs/agents/issue-tracker.md#guiding-the-owner). Give one action at a time and wait. Provide each timed or offline sequence as a short read-first group. Use the speaker and Bluetooth, on a prepared stream and again after verified download, network removal and cold relaunch. Confirm the actual source each time.

- Listen with skipping off first. Identify speech and break boundaries, then compare the same recording with skipping on. Use 1×, 1.5× and 3× with neither effect, Smart Speed only, Voice Boost only and both. Change speed near a host read. Record each missing or repeated word, ad heard, boundary time, click, gap, wait and stall separately.
- Lock facing away and leave face down for at most two minutes. Check uninterrupted playback, controls, interruption and resume. Resume automatically inside a confirmed break, then seek there manually. The manual pass should play it. Use Undo within 15 seconds to replay a break. Disabling automatic skipping should leave the complete recording available.
- Check a single advance in Manual and Sequential playback, trailing Undo returning to the prior episode, the successor's saved place and offline stopping at a missing copy. Use only test episodes, preserving existing downloads.
- End the session with the rollback below. Verify revocation on refresh and ordinary fallback on a new stream without a prepared download. Leave the gate and timer off pending evaluation.
- Record only commit, build, observed source, route, settings, measured times, markers heard and outcome under the follow-up's Comments. Leave missing observations open. Never commit raw logs, recordings from a Listener, account details, URLs or screenshots.

## Operating decision and rollback

Any editorial loss blocks the affected skip. Stop the pilot on speech loss or isolation failure. Keep the recording intact for Undo or manual replay. Do not enable daily use until physical listening passes, authorization is verified and the owner approves. The [operator guide](README.md) covers installation, job limits and recovery. Review backlog, failures, retries, elapsed time, usage and storage before expanding.

For rollback, set `enabled` to false on the server-only `pilot` row and stop the worker timer as described in the guide. No rebuild is required. Verify no new downloads by the worker, no new grants or renewals and hidden controls after successful refresh. The loopback test toggles this row, checks denial and restores only its disposable gate. Other cases revoke during analysis and at publication. A failed eligibility read leaves the last local decision in place. New grants and renewals still require a successful server check. An explicit negative refresh immediately invalidates in-app range reads, including pending replies. Buffered audio may drain. If the pinned retry fails after playback started, choose the publisher's version to restart at zero. An already issued S3 URL can stay valid outside the player for up to five minutes. Offline copies cannot receive immediate revocation. Leave the gate disabled until the cause is corrected and the affected cases are reverified.
