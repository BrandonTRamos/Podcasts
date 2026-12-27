# Owner pilot verification

**Hold daily use.** The reference recordings pass local checks. Physical playback, real-show accuracy, capacity and production authorization remain unverified. Release with the gate off and the timer stopped. Only the scoped owner check below calls for temporary activation. Other Listeners stay on ordinary playback.

## Reproduce from the repository root

Use the [worker prerequisites](README.md#verify-locally), FFmpeg with Flite, and a clean `npm ci`. The loopback harness creates an isolated home and temporary tables and bucket. Never give it live inputs. The following commands run without a timer, model login or deployment.

```sh
npm run check
uv run scripts/adSkipping/test/local.py
uv run amplify/preparedAudio/test/local.py
```

On a Mac with Xcode 27 run the unsigned [AppTests scheme](../../docs/iphone/capacitor-and-swift.md#swift-unit-tests-ticket-05) from the **same commit**. Check that both `testPilot` cases actually ran and that the full suite passed.

```sh
xcodebuild test -project ios/App/App.xcodeproj -scheme AppTests -destination 'platform=macOS'
```

The [schedule suite](test/schedule.ts) discovers releases from the date index, downloads a synthetic publisher's bytes, replays one analysis reply per recording, removes qualifying ads and publishes the resulting audio and timeline to versioned Moto S3. It checks that the DynamoDB ready row contains a timeline digest and no playback skips. The resolver reads the episode owner and live fixture gate. Two signed 206 responses per take must match the version, byte ranges, entire MP3 and digest. This tests the application decision with synthetic AppSync identities. Moto does not prove AWS IAM or Cognito enforcement.

The [shared inputs](test/pilot/) include legacy source fixtures and a verified version 2 edit. Encoder versions can change MP3 bytes. The suite validates each file's own digest and compares the generated edit and the native reference edit against the same three independently authored speech windows. The native [pipeline tests](../../ios/App/AppTests/StreamingSmartSpeedPipelineTests.swift) decode the fixtures through scripted 206 responses, verify the assembled files in the real download store and reopen the Library without network access. With the edited file, both skipping settings must produce the same nine seconds of PCM. The sink captures PCM before the speaker. A separate mismatched transfer must fail even when the file size and duration match.

### Listening key

Both original files are 18 s, mono, 44.1 kHz, 144,657 bytes. Listen to the originals first to learn the synthetic voice, intentional pauses and quiet background tones. [generate.py](test/pilot/generate.py) documents the original lines and authoring process. [render.ts](test/pilot/render.ts) produced the 71,124-byte `spots-edited.mp3` and the corresponding grant metadata. Never regenerate expected results as part of a test.

| Source time | spots.mp3 | Expected in the edited recording |
| --- | --- | --- |
| 0–2 s | Red offer | Start with Alpha |
| 2–5 s | Alpha, criticism of Orbit | Entire review |
| 5–8 s | Same host reads Blue offer | One cut to Bravo |
| 8–11 s | Bravo, repeated test | Entire sentence |
| 11–15 s | Green then Gold offers | One cut to Charlie |
| 15–18 s | Charlie, ending | Entire ending |
| 0–18 s | review.mp3, Delta through Foxtrot | All words including the brand comparisons |

The scripted Green and Gold offers share an edge at 13 seconds. They produce one cut. A [separate boundary test](boundaries.test.ts) checks that a short editorial marker survives even when nearby ad spots are joined.

The shared manifests now expect `astra-6.3-v7` with the same audio and intervals. Run `npm test -- scripts/adSkipping` with Flite for the additional scripted case. The ad starts at 430 s, spans the 440–480 s overlap during its terms and ends after the closing offer at 490 s. The next ten seconds contain a standalone disclosure and a below-threshold read. Both must play unchanged before the next ad at 500 s.

### Edited reference result on Linux, 2026-12-26 (`astra-6.3-v7`)

The loopback harness delivered the nine-second edit and the byte-identical 18-second review. Both grants contained zero playback skips. Every three-second editorial window decoded at its expected location with less than 1% residual energy against the source. The [renderer tests](render.test.ts) check sample-exact stereo WAV edits, the surviving content after a mid-file channel or sample-rate change, chapter retiming and rejection of stale, empty and malformed edits. These checks use synthetic speech and recorded decisions. Model accuracy, actual ad boundaries on real shows and physical playback remain separate checks.

### Historical version 1 result on Linux, 2026-12-25 (`astra-6.3-v5`)

| Measure | Observed scope |
| --- | --- |
| Missed ads | 0 of 4 scripted spots, three breaks. No independent model accuracy estimate. |
| Editorial loss | 0 missing, repeated or altered samples in the 396,900 retained frames and 793,800 control frames. |
| Timing | 0 frames of error against the authored windows at 44.1 kHz. The unedited source timeline remains 18 s. |
| Buffering | All four loopback ranges arrived. Device startup delay, underruns, gaps, clicks and clipped syllables remain unmeasured. |
| Processing time | 883 ms across two scheduled polls in one local run, including recorded replies. No live inference or queue delay measurement. |
| Usage | Two jobs, 0.6 source minutes, 0.6 clip minutes, two replay turns, 289,314 published bytes. Live tokens, cost and throughput unknown. |

That loopback test rendered the granted version 1 intervals with FFmpeg. A temporary Linux Swift check also exercised the range reader, delayed transfers, cold restore and native ad reader with 256, 1,152, 4,096 and 11,025 frame reads. It used Swift Crypto, Linux file metadata, FFmpeg decoding and in-memory PCM instead of Apple frameworks. Treat Mac CI and physical listening as separate evidence.

## Before a phone session

The owner chose post-release listening on 2026-12-24. The [phone checks](../../docs/iphone/phone-checks.md) require a deployed schema for this change. A ticket build could request fields missing from production. Track physical evidence in the [separate follow-up](../../.scratch/podcast-ad-skipping-post-release/issues/01-owner-iphone-listening.md). The synthetic listening key above applies only to the reference recordings.

1. Confirm production deployed the merged `main` revision with the pilot disabled. Verify the corresponding TestFlight build number, owner access and installed version before testing. Keep the existing login and app data. Never sign out, switch accounts, reinstall or remove existing downloads for this check.
2. Match the deployment reader, gate and worker to the verified owner subject. Obtain explicit owner approval for sending each show's audio to OpenAI before adding its ID to [APPROVED_SHOWS](README.md#prepare-a-pilot-installation). Leave all other shows excluded. Do not involve another Listener's Library.
3. Enable the gate only for the owner session. Leave the timer stopped. Use a single worker poll (`systemctl --user start tincan-worker.service`) for eligible new releases from the approved shows. Confirm that access is restricted to the owner. Choose a prepared episode without an existing download. If a case requires an unavailable recording, leave it open.

### Listening session and evidence

Follow [owner guidance](../../docs/agents/issue-tracker.md#guiding-the-owner). Give one action at a time and wait. Provide each timed or offline sequence as a short read-first group. Use the speaker and Bluetooth, on a prepared stream and again after verified download, network removal and cold relaunch. Confirm the actual source each time.

- With automatic skipping enabled, start an edited stream. Use 1×, 1.5× and 3× with neither effect, Smart Speed only, Voice Boost only and both. Change speed near a cut. Record each missing or repeated word, ad heard, boundary time, click, gap, wait and stall separately.
- Lock facing away and leave face down for at most two minutes. Check uninterrupted playback, controls, interruption and resume. Test a chapter, show-note link and transcript cue after a cut. Seek to a removed section and verify playback continues at the next retained audio. Confirm the downloaded edit still plays offline.
- While online, choose **Play Original** from the episode's **…** menu. Check that the publisher starts from the beginning even with an edited download. Dynamically inserted ads may differ. The edited download must stay intact.
- Check a single advance in Manual and Sequential playback, the successor's saved place and offline stopping at a missing copy. Use only test episodes, preserving existing downloads.
- End the session with the rollback below. Verify revocation on refresh and ordinary fallback on a new stream without a prepared download. Leave the gate and timer off pending evaluation.
- Record only commit, build, observed source, route, settings, measured times, markers heard and outcome under the follow-up's Comments. Leave missing observations open. Never commit raw logs, recordings from a Listener, account details, URLs or screenshots.

## Operating decision and rollback

Stop the pilot on speech loss or isolation failure. Use **Play Original** to return to the publisher. The edit does not contain the removed audio. Do not enable daily use until physical listening passes, authorization is verified and the owner approves. The [operator guide](README.md) covers installation, job limits and recovery. Review backlog, failures, retries, elapsed time, usage and storage before expanding.

For rollback, set `enabled` to false on the server-only `pilot` row and stop the worker timer as described in the guide. No rebuild is required. Verify no new downloads by the worker, no new grants or renewals and hidden controls after successful refresh. The loopback test toggles this row, checks denial and restores only its disposable gate. Other cases revoke during analysis and at publication. A failed eligibility read leaves the last local decision in place. New grants and renewals still require a successful server check. An explicit negative refresh immediately invalidates in-app range reads, including pending replies. Buffered audio may drain. If the pinned retry fails after playback started, choose the publisher's version to restart at zero. An already issued S3 URL can stay valid outside the player for up to five minutes. Offline copies cannot receive immediate revocation. Leave the gate disabled until the cause is corrected and the affected cases are reverified.
