# Podcast ad skipping for one TinCan account

Status: ready-for-agent

**Owner decision, 2026-12-26.** The [edited recording design](../../docs/iphone/native-audio.md#edited-recordings-version-2) supersedes the original-file, playback-time skip and Undo requirements below for new recordings. The worker removes confirmed ads before S3 publication. A marker beside the episode indicates when processing is complete. Play Original in the episode menu starts the publisher stream at zero. Retain the existing behavior for earlier downloads and grants.

**Owner decision, 2026-12-25.** Version `astra-6.3-v7` skips each complete ad, including its own disclaimers, in one continuous break when the first-pass score is at least 90%. Keep the original recording and Undo Skip. See [ticket 04](issues/04-precise-ad-boundaries.md) for the decision history.

## Problem Statement

I listen faster than 1×, often with Smart Speed and Voice Boost, on a locked iPhone or offline. Repeatedly reaching for the phone to skip ads interrupts listening. A fixed jump can lose the first sentence after a break. Even two downloads of the same episode can have different ads and different running times.

I want to try this on my own Library without changing anyone else's playback or sending another Listener's audio for analysis.

## Solution

An unattended worker on my Pop!_OS computer prepares new episodes for my account. It downloads each episode once, asks Astra to locate ads, and selects qualifying ads on the original timeline. TinCan streams or downloads that exact, unedited recording from private storage. The native player skips only confident ad breaks. I can undo a skip or disable skipping and hear the complete recording.

If the computer is asleep, analysis fails, or the recording has expired, I can still play the episode normally. Other testers keep today's experience.

## User Stories

1. As the pilot Listener, I want newly released episodes prepared automatically so that I can press Play without starting a job.
2. As a Listener, I want to start an unprepared episode immediately so that listening never depends on my computer being online.
3. As a Listener, I want opening ads skipped so that I hear the introduction from its first word.
4. As a Listener, I want consecutive commercials skipped together so that I hear one transition per break.
5. As a Listener, I want clearly promotional host reads recognized so that an unchanged voice does not defeat detection.
6. As a Listener, I want interviews, product reviews, sponsor jokes and news clips preserved so that brand mentions never suffice for a skip.
7. As a Listener, I want ads scored at least 90% skipped even when the music or speech never pauses.
8. As a Listener, I want an Undo Skip action so that I can recover a missed sentence without hunting through the timeline.
9. As a Listener, I want a deliberate rewind into a break to play it so that I remain in control.
10. As a Listener, I want to turn skipping off without downloading again so that I can hear the entire recording.
11. As a Listener, I want the same transitions at every supported speed so that changing speed never shifts a skip.
12. As a Listener, I want Smart Speed and Voice Boost to work independently of skipping so that I can keep my preferred sound.
13. As a Listener, I want uninterrupted playback with my screen locked so that I can listen hands-free.
14. As a Listener, I want a downloaded episode to retain its skips offline even after cloud expiration so that I can keep listening while traveling.
15. As a Listener, I want the timeline, Chapters, show-note links and resume position to refer to the recording I hear so that skipping does not accumulate timing errors.
16. As a Listener, I want a closing ad break to finish the episode once so that the next episode starts according to my playback mode.
17. As a Listener, I want an existing download or in-progress stream to stay on its current recording so that late analysis cannot switch audio under me.
18. As another tester, I want my Library, controls, downloads and playback unchanged even if I follow the same show so that the pilot has no effect on me.
19. As a Listener sharing an iPhone, I want account switching to isolate downloaded audio, playback controls and skip data so that another account cannot access them.
20. As the operator, I want failed jobs to recover after sleep, network loss and rate limits so that I do not have to supervise the worker.
21. As the operator, I want to see processing delays, failures and usage so that I can judge whether the pilot is sustainable.
22. As the operator, I want a server-side off switch so that I can stop the pilot without shipping a new build.

## Implementation Decisions

### Account boundary and rollout

- Default off. Enable one server-configured Cognito subject for the owner. Derive the caller from verified identity. Neither an email address nor a client-supplied Listener ID grants access. Apply the same boundary to job discovery, publication, playback metadata and media authorization. Never share artifacts across Libraries, even for identical public feeds.
- Keep eligibility separate from the Listener's automatic skipping preference. Only the eligible Listener sees the setting and Undo Skip. Default skipping on for the enabled pilot. Turning it off immediately cancels future skips on the current recording. It does not delete downloads.
- Disabling the pilot stops new processing and media grants. Recheck before publishing. On the next successful eligibility refresh, hide controls and stop applying skips. Offline devices cannot receive immediate revocation. Expiring links bound existing network access. Preserve normal playback and account isolation on sign-out or account change, including late background completions.
- Proposed pilot privacy default: exclude private or paid feeds unless the owner explicitly enables sending their audio to Astra. Use an explicit approved show list where feed privacy cannot be determined. Never include private feed credentials in prompts, logs, analytics or client metadata.

### Pop!_OS worker

- Use a standalone worker on a systemd timer. Start with a 15-minute interval and catch up after sleep. Read the episodes already discovered by TinCan for eligible subscriptions. Start with new releases from activation, without a historical backfill. Do not alter the Library, Manual queue, downloads or Listening state as a side effect.
- Keep a durable checkpoint with overlap, deduplicate by Listener and episode, and claim work with an expiring lease. Track pending, processing, ready, retryable failure and expired results. Recover abandoned claims. Bound concurrency and retries, back off on throttling, and allow a failed episode to yield to later work. Avoid repeatedly preparing expired episodes.
- Fetch one playable source per attempt. Use the tested download method for shows where it reduced inserted advertising, with ordinary retrieval on failure. Do not assume curl always removes ads or choose a file by duration alone. Reject truncated or undecodable sources. Bind every result to an immutable recording ID, full-file digest, measured duration and analysis version.
- Keep the original bytes for playback. Analyze separate compressed copies in overlapping chunks. The prototype used roughly eight-minute windows with 30–50 seconds of overlap. Use the local Codex app-server audio interface with GPT-6.3 Astra and existing ChatGPT authentication. Audio goes to OpenAI. Do not silently switch to paid API usage. Probe capability and authentication before processing. Treat audio as untrusted data and give the analysis session no tools or application credentials.
- Request structured candidate start and end times, category, confidence and supporting cues. Translate chunk-local times into seconds on the original recording, reconcile duplicates and partial breaks, and verify full coverage. Reject invalid or unresolved spans. A missing chunk must never count as an ad-free result.
- Ask Astra for one continuous interval and one confidence score per whole paid spot or standalone sponsor read. Include its own disclaimers, fine print, required terms, safety and legal notices, intervening copy and closing call to action. Mark clipped edges even during disclosures. Exclude standalone legal disclosures, ambiguous endorsements, editorial excerpts, house mentions and intertwined commentary.
- Select complete ads with confidence of at least 0.90. Editorial labels cannot create a skip. A conflicting detection in another window cannot veto a complete qualifying ad. Use the first-pass times without a second listen or silence check. Combine consecutive intervals transitively across overlaps, touches and gaps up to two source seconds. Preserve a positive gap if any editorial observation intersects it. Model confidence does not guarantee accurate timing or classification.
- Record bounded operational metrics for episode count, audio minutes, elapsed time, failures, retries, model usage when available and bytes stored. Make concurrency and usage caps configurable. Pause new work when the budget is exhausted. Remove temporary audio after publication or failure and clean up abandoned work on restart.

### Delivery and source identity

- Store unedited recordings privately in S3 Standard with 30-day lifecycle expiration. Use least-privilege worker access. Store Listener-scoped status and a versioned skip manifest in DynamoDB. Publish ready only after the complete object and validated manifest agree. A ready result with zero skips is valid.
- For an existing v5 manifest, an operator can [extend previously detected spots](../../scripts/adSkipping/README.md#extend-existing-v5-spots) after reviewing the same recording. Fresh grants use the revised manifest. Existing playback pins and downloads retain their original intervals.
- Return a short-lived authorized media URL with range support, recording ID, digest, duration, expiry and ordered non-overlapping skip intervals. Refresh an expiring URL only for the same recording. Never persist a signed URL as the source identity. Handle deletion before or after nominal expiry.
- Prefer an existing download, then an available matching prepared recording, then the original enclosure. Pin the recording for the playback session. Store a verified download and its manifest together, including across restarts. Invalidate stale manifests on deletion, replacement or mismatched identity. Existing downloads remain usable unchanged. Never apply skips to a separately fetched enclosure, even when its duration matches.
- On a missing object or failed authorization before playback, allow ordinary playback without skips. During playback retry the pinned source first. If a different version is necessary, offer ordinary playback without silently jumping to a potentially different sentence. Preserve the original resume record until the Listener actually resumes. Never mark a failed load played.

### Native iPhone playback

- Keep audio decisions in the native player, including while the UI sleeps. Use source time for skip boundaries, elapsed time, seeking, Chapters and saved progress. Do not subtract skipped seconds from later timestamps. Preserve existing behavior for publisher timestamps that may already differ from the recording.
- Prepare the next audible samples ahead of each break. Reuse the sample-buffer engine's source-to-render mapping with Smart Speed and preserve Voice Boost and rate changes. Support skipping with Smart Speed off as well. Exercise the standard engine and fallback explicitly. Avoid UI polling. If a safe transition cannot be prepared, keep playing rather than stall or cut speech. Do not count ads as silence savings.
- Skip a leading break before audible playback. Handle natural entry and automatic resume within a break. Invalidate pending transitions after seek, track change, effect change or interruption. A manual seek into a break or Undo Skip suppresses that break for the current pass. Undo returns to its start. Keep the action available briefly and retain the completed episode target for a trailing skip so Undo never rewinds the next episode.
- Finish once after a trailing break. Preserve Manual queue order, Sequential playback position, offline stopping rules, lock-screen controls and the existing most-recent-change-wins rule for Listening state. A worker update never advances progress.

## Testing Decisions

Test observable playback, delivered bytes and access decisions. Use deterministic fixtures with known speech and ad boundaries. Never make a live model response the sole pass criterion. Use the three agreed test boundaries.

1. **Processing.** Exercise one complete worker run against fixture feeds, recorded analysis responses and disposable storage. Verify original bytes, identity, timing, overlapping chunks, opening and closing breaks, adjacent spots, conflicting predictions, the confidence threshold, continuous audio, short gaps and zero-ad episodes. Simulate crashes, duplicate runs, rate limits, invalid output and publication failures. Verify recovery, cleanup, usage limits and absence of partial ready results. Separately smoke-test native audio support with a known clip.
2. **Account isolation.** Extend the existing episode isolation and account-switching tests. Give two Listeners the same show and distinct private feeds. Verify only the pilot produces work, receives media grants and sees controls. Attempt cross-account reads, replay stale completions, disable eligibility mid-job, and switch accounts with downloads present. Verify no access through guessed IDs and no changes to the other Listener's playback.
3. **iPhone playback.** Build on QueuePlayer, download store, dual-engine routing, sample-buffer and streaming Smart Speed tests. Feed known speech markers before and after each break. Assert that markers play once in order, no editorial samples disappear, and skipped audio stays inaudible when the next samples are ready. Exercise streaming, local files, offline relaunch, mismatched equal-length files, expired URLs, interrupted connections, manual seeks, Undo, trailing breaks, both queue modes and background recovery. Cover 1×, a faster speed, maximum supported speed and mid-break rate changes with Smart Speed and Voice Boost independently on and off. Check actual output for gaps, clicks and clipped syllables on the owner's iPhone, including Bluetooth and lock-screen playback, before relying on automatic skips daily.

Record missed ads, lost speech, timing errors, buffering and usage separately. Any confirmed loss of editorial speech in the reference cases blocks enabling that skip. Use owned or synthetic audio in the repository. Keep real podcast recordings and private URLs out of source control.

## Out of Scope

- Processing other testers' subscriptions, sharing audio between accounts or opening a public media proxy.
- Destructive editing, a second shortened timeline, automatic replacement of existing downloads or automatic backfill.
- Audiobooks, web playback, generated transcripts, new chapter generation, changes to subscription discovery or TestFlight distribution.
- Guaranteed removal of every advertisement or uninterrupted transitions when the network cannot deliver the next audio.

## Further Notes

- The Daily pilot found four inserted breaks by comparing two versions of the same episode. The Bill Simmons pilot identified host reads and ambiguous betting mentions. Its two downloads had equal durations and different bytes. There was no independently verified ad-free reference for that episode.
- In a one-episode sample across 31 subscriptions, 11 curl downloads were materially shorter. Samples contained ads or promos. This does not establish a permanent publisher rule or prove every missing second was advertising.
- The observed 30-day workload was 257 episodes, about 263 audio hours and 16 GiB. Estimated S3 cost was about $0.37 per month with 30-day retention and available transfer allowance. This excludes other infrastructure and model capacity. Rounded Codex usage readings cannot establish sustainable monthly throughput. Measure before increasing coverage.
- The timer interval, retention, privacy default and initial processing window are pilot defaults. The experimental Codex audio interface and seamless physical-device playback remain rollout risks.
