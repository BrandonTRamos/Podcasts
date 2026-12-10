# TinCan: Streaming Smart Speed

Status: ready-for-agent

Vocabulary: see `CONTEXT.md` (**iPhone app**, **Listening state**, **Listening change**, **Playback log**, **Voice Boost**, **Smart Speed**, **Chapter**, **Embedded chapters**, **Preview episode**).

Respects ADR 3 (the **iPhone app** is the only client) and ADR 2's core principles (Capacitor shell with our own native Swift audio, zero third-party native dependencies, and native code that never waits for JavaScript).

> _Extends ADR 2 (native audio around Apple's queue player):_ ADR 2 built native playback exclusively on `AVQueuePlayer`. On-device iPhone measurements subsequently proved that `AVPlayer` cannot shorten silences cleanly—changing `player.rate` or calling `playImmediately(atRate:)` loses ~80–210 ms of real time per transition, erasing time saved and causing audible stutters, while extra source pulls inside `MTAudioProcessingTap` violate the tap's 1:1 filter contract and desynchronize `AVPlayer`'s timeline clock. This spec extends TinCan's own Swift audio plugin with a second Apple-frameworks-only playback engine (`AVSampleBufferAudioRenderer` + `AVSampleBufferRenderSynchronizer` + `AudioToolbox`) used when **Smart Speed** is enabled, while keeping `AVQueuePlayer` when **Smart Speed** is off and as automatic fallback for HLS or unsupported streams.

## Problem Statement

**Smart Speed** on the **iPhone app** currently fails to shorten podcast silences cleanly during listening.

Two `AVPlayer`-based attempts hit hard platform limits:

- Modulating `AVPlayer`'s playback rate on silent pauses (both via `player.rate` and `playImmediately(atRate:)`) introduced an internal ~80–210 ms real-time gap on every rate transition on the owner's iPhone, making pauses stutter while saving no net listening time.
- Dropping silent samples inside `MTAudioProcessingTap` via extra source pulls fails because `MTAudioProcessingTap` is an in-place 1:1 render filter rather than a variable-rate pull source; even where extra pulls return frames, `AVPlayer`'s internal clock counts output frames, causing unbounded timeline drift, replayed audio on pause/resume, and broken end-of-episode timing.

Because the owner streams most episodes (and previews unsubscribed shows) rather than waiting for full downloads, TinCan needs a native streaming playback pipeline where **Smart Speed** trims sustained silences smoothly in real time with zero stutters, zero timeline drift, and fast stream startup—while working identically on downloaded copies, queued episodes while locked, and **Preview episodes**.

## Solution

Add a native Swift, Apple-frameworks-only streaming PCM playback engine to the **iPhone app** alongside the existing `AVQueuePlayer` path, selected automatically whenever **Smart Speed** is on:

- **Fast-start streaming and local playback**: Stream remote episodes progressively over `https` so playback begins within roughly a second without waiting for the full episode to download, while caching downloaded bytes locally during playback so pauses, rewinds, and skips back never re-hit dynamic-ad hosts. Locally downloaded episodes read directly from disk through the same PCM processing pipeline.
- **Click-free lookahead silence trimming**: Decode compressed podcast audio to linear PCM on a background queue, inspect a short lookahead window before audio is rendered, keep natural brief pauses intact, and remove excess sustained silence with smooth short crossfades—leaving playback rate completely steady so there are zero rate-change gaps or stutters.
- **Seamless Voice Boost and playback speed**: Pass trimmed PCM directly through the existing **Voice Boost** Audio Unit chain when **Voice Boost** is also enabled, and render through `AVSampleBufferAudioRenderer` + `AVSampleBufferRenderSynchronizer` using Apple's `.timeDomain` pitch-preserving speed algorithm across the full `0.5×`–`3.0×` range.
- **Exact, zero-drift timeline**: Map rendered audio timestamps back to exact source episode timestamps so elapsed position, **Listening state**, **Listening changes**, **Chapters**, Lock Screen scrubbing, pause/resume, skips, and end-of-episode queue advancement remain accurate regardless of how much silence is trimmed.
- **Zero-regression fallback and zero UI/bridge changes**: Keep the existing `AVQueuePlayer` path untouched whenever **Smart Speed** is off (and as automatic silent fallback for HLS or stream containers the custom parser cannot open). Existing Now Playing controls, persisted device settings, and the Capacitor bridge require no changes.

## Language

Updates one existing glossary term in `CONTEXT.md` when built:

- **Smart Speed**: Real-time native silence shortening that detects sustained silent gaps in decoded audio and smoothly trims excess silence before playback, keeping speech at the listener's chosen speed with accurate episode timestamps. _(Replaces the earlier definition describing temporary playback-rate boosts.)_

## User Stories

### Smart Speed listening experience

1. As the owner, I want **Smart Speed** to shorten sustained silent pauses smoothly without clicks, pops, gaps, or stutters, so that podcast conversations feel naturally tighter rather than choppy.
2. As the owner, I want brief natural pauses between words and sentences to remain intact (keeping a short head of silence scaled to my chosen playback speed), so that speakers never sound unnaturally run together.
3. As the owner, I want the first syllable after every trimmed silence to start crisply and unclipped at my chosen speed, so that no words are swallowed or rushed.
4. As the owner, I want **Smart Speed** to work cleanly across my full playback speed range (`0.5×` to `3.0×`) with natural speech pitch, so that raising base speed never disables silence shortening or degrades voice quality.
5. As the owner, I want **Smart Speed** and **Voice Boost** to remain completely independent—both off, **Voice Boost** only, **Smart Speed** only, or both on together—so that I get the exact combination I choose.
6. As the owner, I want toggling **Smart Speed** on or off while an episode is playing to take effect smoothly at my exact current place without restarting the episode, losing my position, or replaying trimmed audio.
7. As the owner, I want toggling **Voice Boost** on or off while **Smart Speed** is active to take effect promptly during playback without interrupting or restarting the episode.
8. As the owner, I want toggling **Smart Speed** or **Voice Boost** while paused to stay paused and take effect immediately when I next press play.

### Streaming, seeking, and audio formats

9. As the owner, I want a streamed episode with **Smart Speed** on to begin playing promptly once initial bytes arrive rather than waiting for the entire episode to download, so that streaming still feels instant.
10. As the owner, I want streamed podcast formats in common real-world use—CBR MP3, VBR MP3 (with or without Xing/VBRI headers), and fast-start M4A/AAC—to stream and trim silence reliably, including across multiple `https` redirects.
11. As the owner, I want pausing, skipping back, or scrubbing into already-streamed audio to play from the local stream cache rather than re-fetching from the publisher, so that playback is instant and dynamic-ad hosts cannot swap the audio underneath me.
12. As the owner, I want seeking or skipping forward into an unbuffered part of a streamed episode to jump cleanly using HTTP byte-range requests when the host supports them, so that long episodes remain freely scrubbable.
13. As the owner, I want streams hosted without byte-range support—or non-optimized M4A files whose metadata sits at the end of the file—to either play cleanly when supported or fall back silently to standard playback without failing the episode.
14. As the owner, I want HLS streams or any container format the streaming parser cannot decode to fall back automatically and silently to standard `AVQueuePlayer` playback (preserving **Voice Boost** where supported), so that **Smart Speed** can never break playback of a show.

### Downloaded copies and Preview episodes

15. As the owner, I want **Smart Speed** to work identically on locally downloaded episodes, including completely offline in airplane mode, with fast accurate seeking across the entire file.
16. As the owner, I want a streamed episode whose download finishes in the background to transition cleanly to its stored copy when reloaded or resumed, keeping **Smart Speed** and **Voice Boost** active.
17. As the owner, I want **Smart Speed** (alone or with **Voice Boost**) to work identically on ephemeral **Preview episodes** without saving **Listening state** or leaving cached stream files behind indefinitely.

### Exact timeline, Listening state, Chapters, and Lock Screen

18. As the owner, I want the displayed elapsed position, scrubber, and Lock Screen progress bar to track the exact place in the original episode that I am hearing—even after minutes of silence have been trimmed over an hour-long episode.
19. As the owner, I want pausing and resuming after trimming silence to resume from the exact moment I paused, never jumping backward to replay trimmed dead air.
20. As the owner, I want skipping back, skipping forward, scrubbing, and tapping **Chapter** entries or show-notes timestamps to land accurately relative to the real episode position I just heard.
21. As the owner, I want **Listening state** and **Listening changes** stored natively while playing, pausing, or locking the phone to record my accurate episode position so sync across runs stays exact.
22. As the owner, I want **Embedded chapters** to continue being read and shown while **Smart Speed** is on, without forcing a redundant full download of a streamed episode.
23. As the owner, I want the Lock Screen and Now Playing readout to show my chosen base playback speed calmly while staying synchronized with my true episode position.
24. As the owner, I want an episode to finish at its true audio end—never cutting off early and never hanging in silence at the end because trimmed silence shifted the clock.

### Background playback, queue, route changes, and interruptions

25. As the owner, I want **Smart Speed** streaming and downloaded playback to continue reliably while my iPhone is locked and JavaScript is suspended, with efficient buffering so battery use stays reasonable.
26. As the owner, I want native queue advancement while locked to move cleanly into the next queued episode with **Smart Speed** and **Voice Boost** preserved, including when consecutive episodes have different sample rates or channel counts.
27. As the owner, I want switching audio output routes (iPhone speaker, Bluetooth headphones, AirPods, CarPlay) while **Smart Speed** is playing to keep playing cleanly without stalling or losing position, and disconnecting headphones to pause just as before.
28. As the owner, I want audio interruptions (phone calls, alarms, navigation prompts) and iOS media-services resets to pause, resume, or recover cleanly according to TinCan's existing interruption rules, never playing unexpectedly while paused.
29. As the owner, I want transient network drops or stalls while streaming with **Smart Speed** to trigger TinCan's existing recovery/retry and offline handling cleanly rather than hanging silently or crashing.

### Zero overhead when off, cleanup, and Playback log

30. As the owner, I want turning **Smart Speed** off to return to the untouched `AVQueuePlayer` path (with zero audio tap when **Voice Boost** is also off), so default playback carries zero added risk or overhead.
31. As the owner, I want temporary stream cache files to remain bounded on disk, protected for locked playback, excluded from iCloud backup, and cleaned up automatically when episodes finish, switch, or stop.
32. As the owner, I want the **Playback log** to record which playback engine ran, sanitized fallback or recovery reasons, and one concise summary line per stretch of playing (silences trimmed, time trimmed, seeks/auto-flushes/underruns) without ever logging episode URLs, headers, or per-silence spam.

## Implementation Decisions

### Decided without discussion

These calls fill in details left open in the conversation; each is small and easy to revise:

- **Silence detection & crossfade defaults**: Reuse the existing RMS thresholds (`-40 dBFS` silence entry, `-35 dBFS` speech exit with hysteresis) evaluated over `20 ms` windows via `vDSP`, preserving `200 ms × baseSpeed` of head silence at the start of every pause so conversational pacing stays natural, keeping a `20 ms` pre-speech guard before speech onset, and applying a `5 ms`–`10 ms` equal-power/cosine crossfade across every cut so splices are click-free.
- **Lookahead window size**: Buffer `0.5 s`–`1.0 s` of decoded linear PCM ahead of the silence trimmer on the background decode queue so the trimmer sees full pauses and upcoming speech onsets before emitting frames, while keeping memory overhead tiny (< 500 KB).
- **Renderer buffer depth**: Maintain approximately `0.75 s`–`1.5 s` of trimmed PCM enqueued in `AVSampleBufferAudioRenderer` while playing—deep enough to tolerate brief network jitter and allow CPU sleep while locked, shallow enough that live **Voice Boost** / **Smart Speed** toggles take effect promptly (and flush-and-re-enqueue can make toggles near-instant).
- **Stream startup threshold**: Begin parsing and decoding as soon as the first `~32 KB`–`64 KB` of response bytes arrive (or the entire file if smaller), rather than waiting for a fixed percentage of the episode.
- **Temporary stream cache policy**: Store active stream cache files in the app's `Caches` directory with `.completeUntilFirstUserAuthentication` file protection and `isExcludedFromBackup = true`. Keep only the currently loaded episode's stream cache (plus an optional pre-fetched next episode cache when near episode end), deleting stale stream cache files on episode switch, stop, and app launch.
- **Non-optimized M4A handling**: If `AudioFileStream` reports `kAudioFileStreamError_NotOptimized` (metadata atom at EOF), attempt one tail byte-range open via `AudioFileOpenWithCallbacks` + `ExtAudioFile` when the host supports `Range` and provides `Content-Length`; otherwise fall back silently to `AVQueuePlayer` for that episode load.
- **Retire superseded `AVPlayer` Smart Speed experiments**: Once the streaming sample-buffer engine is wired and verified, remove the idle `AVPlayer` rate-modulation schedule/policy (`SmartSpeedSchedule`, rate-boost policy branches) and the `MTAudioProcessingTap` extra-pull silence-trimmer experiment (`SilenceTrimmer`), keeping the tap solely for standalone **Voice Boost** when **Smart Speed** is off.

### Dual-engine playback seam

- Introduce a thin main-actor playback engine interface owned by the native queue player, encapsulating single-item transport: loading a source (stream URL or local copy) at a starting media position, play, pause, seek, setting base speed, updating live effect flags, querying exact media position, duration, buffered lookahead, and emitting lifecycle callbacks (ready, status/waiting changes, ended, failed, engine fallback, and summary stats).
- Keep **all** higher-level orchestration in the existing queue player unchanged: upcoming queue and pre-fetching, **Listening change** persistence, `Place` / `Recovery` / `Interruptions` / `PlaybackEvents` state machines, Lock Screen (`MPNowPlayingInfoCenter` & `MPRemoteCommandCenter`), background task assertions, and the Capacitor `Audio` plugin contract.
- Two engine implementations sit behind this interface:
  1. **Standard `AVQueuePlayer` engine**: Used whenever **Smart Speed** is off, and as automatic fallback when the sample-buffer engine cannot decode a stream (e.g., HLS or unsupported container). Retains existing `MTAudioProcessingTap` attachment for standalone **Voice Boost** (and attaches no audio mix when both effects are off).
  2. **Sample-buffer streaming PCM engine**: Used whenever **Smart Speed** is on (with or without **Voice Boost**).
- **Engine handoff on Smart Speed toggle**: Toggling **Smart Speed** on or off while an episode is loaded captures the exact current media position and playing/paused intent, tears down the outgoing engine cleanly, and loads the incoming engine at that exact position—preserving paused state when paused, or resuming seamlessly when playing. Toggling **Voice Boost** while **Smart Speed** is already on stays inside the sample-buffer engine without switching engines.
- **Zero JS or bridge changes**: The Capacitor `Audio` plugin, `setAudioEffects`, `NativeAudio` TypeScript contract, device settings storage, and Now Playing UI remain unchanged.

### Progressive HTTP stream and byte cache

- Stream remote episodes through a dedicated HTTP byte source built on `URLSession` (`Accept-Encoding: identity`, enforcing `https` / App Transport Security, following standard redirects, and reporting sanitized error domains/codes only).
- Maintain a single sequential download task writing bytes into a temporary cache file (tracking downloaded byte ranges) so pausing, rewinding, or skipping backward reads directly from disk without issuing duplicate requests that could trigger different Dynamic Ad Insertion (DAI) responses.
- When seeking forward past downloaded bytes (or fetching an M4A trailer), issue an HTTP `Range` request carrying `If-Range` (when an `ETag` or `Last-Modified` validator was supplied by the server) if `Accept-Ranges: bytes` is advertised; if the server rejects ranges or returns a changed resource, wait for sequential progress or surface a clean fallback/retry signal rather than corrupting audio frames.
- Support cancellation and generation tokens so episode switches, stops, or rapid repeated seeks immediately abort stale network reads and never leak bytes into a newer session.

### Audio demuxing and PCM decoding

- **Streamed episodes**: Feed incoming bytes sequentially into `AudioFileStream` (`AudioFileStreamOpen` / `AudioFileStreamParseBytes`) to extract audio format descriptions, magic cookies, packet descriptions, data offset, bitrate/duration estimates, and seek offsets (`AudioFileStreamSeek`), then decode parsed packets into canonical non-interleaved 32-bit Float PCM via `AudioConverter` (`AudioConverterFillComplexBuffer`).
- **Seeking on streams**: Map target media time to a packet/byte offset via `AudioFileStreamSeek` (with bitrate-based fallback when estimated), request bytes from the byte cache at that offset, feed them with the discontinuity flag, reset the `AudioConverter`, and track the actual decoded media timestamp where playback resumes so the timeline map stays accurate even on estimated MP3 seeks.
- **Downloaded local files**: Open directly with `ExtAudioFile` (`ExtAudioFileOpenURL`) configured to output canonical non-interleaved 32-bit Float PCM, giving exact frame-accurate duration and seeking (`ExtAudioFileSeek`) offline with zero network code.
- **Non-optimized M4A streams**: When `AudioFileStream` returns `kAudioFileStreamError_NotOptimized` and byte-range access is available, open the progressive byte cache via `AudioFileOpenWithCallbacks` wrapped in `ExtAudioFileWrapAudioFileID` (avoiding full-file scans on MP3s, which always stay on `AudioFileStream`). If that cannot open, signal automatic fallback to `AVQueuePlayer`.
- **Unsupported streams (e.g., HLS)**: Detect playlist/unsupported MIME types, URL patterns, or parser format errors immediately and signal silent fallback to the `AVQueuePlayer` engine for the current load.
- **Embedded chapters**: Continue loading **Embedded chapters** asynchronously off the main actor via the existing `AVURLAsset` chapter reader (for both stored copies and streams) once playback becomes ready, preserving existing caching-per-URL and failure behavior.

### Lookahead silence trimmer and Voice Boost DSP

- Run silence analysis, trimming, and **Voice Boost** on a dedicated background serial decode queue (never on Core Audio's real-time IO thread and never on the main actor).
- Maintain a pure-Swift lookahead PCM trimmer operating on non-interleaved 32-bit Float PCM chunks carrying their exact source media start frame:
  - Classify audio in `20 ms` windows via `vDSP` RMS (`-40 dBFS` silence, `-35 dBFS` speech, hysteresis in between).
  - Track consecutive silence duration against the speed-scaled head allowance (`200 ms × baseSpeed`).
  - Once silence exceeds the head plus pre-speech guard, drop excess silent frames while holding back the guard window so speech onset is never clipped.
  - Stitch kept segments with a `5 ms`–`10 ms` cosine/equal-power crossfade across every cut boundary.
  - Emit contiguous output PCM blocks alongside exact source media range metadata (`mediaStartFrame`, `sourceFramesConsumed`, `outputFramesEmitted`, and trimmed-frame count) for the timeline map and stats.
- Pipe each emitted Float32 PCM block through the existing **Voice Boost** processor (`NBandEQ` → `DynamicsProcessor` → `PeakLimiter`) when **Voice Boost** is enabled, and bypass it bit-identically when off; call `reset()` on seeks, flushes, and episode switches.
- Because trimming happens upstream of the renderer and the timeline map tracks every cut, no artificial drift cap is needed.

### Sample-buffer rendering and exact timeline mapping

- Render processed Float32 PCM blocks by wrapping them into `CMSampleBuffer`s with strictly monotonic presentation timestamps (`renderPTS` in the stream's sample-rate timescale) and enqueuing them into `AVSampleBufferAudioRenderer` attached to `AVSampleBufferRenderSynchronizer`.
- Configure `renderer.audioTimePitchAlgorithm = .timeDomain` before starting playback (matching `AVPlayer`'s voice algorithm across `0.5×`–`3.0×`), and control playback rate solely through `synchronizer.setRate(speed, time: currentTime, atHostTime: ...)` when starting, pausing (`rate = 0`), or changing the listener's chosen base speed—never changing rate for silences.
- Drive decoding pull-style via `renderer.requestMediaDataWhenReady(on: decodeQueue)` so the renderer naturally back-pressures the decoder to maintain the target buffer depth without busy loops or excessive memory use.
- **Exact `(renderTime ↔ mediaTime)` timeline map**:
  - Record each enqueued chunk's mapping `(renderStart, renderEnd, mediaStart, mediaEnd)` in a compact ordered buffer, pruning entries well behind the playhead.
  - Interpolate `mediaTime` linearly from `synchronizer.currentTime()` inside the matching entry (returning exact original-episode seconds for UI state, `Place`, `StoredChanges`, `NowPlaying`, skips, and chapters).
  - Never report negative, NaN, or backwards jumps across normal playback.
- **Pause, resume, seek, and live toggles**:
  - Pause/resume sets `synchronizer` rate to `0` / `speed` at `synchronizer.currentTime()` without discarding the timeline map, resuming at the exact heard sample.
  - Seek stops requesting media data, flushes `renderer`, clears the timeline map, resets trimmer and **Voice Boost** state, repositions the decoder to the target media time, anchors `synchronizer` to a fresh render time, and resumes enqueuing.
  - Live **Voice Boost** toggle updates the atomic flag for subsequent enqueued blocks (and optionally flushes and re-enqueues from exact current `mediaTime` for near-instant feedback).
- **End of episode**: When the decoder reaches true EOF and the trimmer flushes its remaining tail buffer, record the final `renderEnd` timestamp and attach a boundary observer on `synchronizer` at `finalRenderEnd` to fire the engine's `ended` callback at the exact moment the last audio sample finishes playing.
- **Automatic flush and error recovery**:
  - Observe `.AVSampleBufferAudioRendererWasFlushedAutomatically` and re-enqueue from the mapped `mediaTime` corresponding to `AVSampleBufferAudioRendererFlushTimeKey`, recording the event in stats.
  - Observe renderer `.failed` status and media-services reset notifications, surfacing failures cleanly through the queue player's existing recovery/reset pipeline.
  - On episode transitions where the next episode has a different sample rate or channel count, flush/recreate the renderer cleanly on the serialization queue before enqueuing the next format so consecutive queued episodes never mismatch formats while locked.

### Playback log telemetry

- Keep all new **Playback log** lines strictly sanitized (`StaticString` words and `LogValue` numbers/flags/failures; never episode URLs, headers, file paths, or raw error text).
- Record concise engine lifecycle events only on state transitions (e.g., engine selection / fallback reason once per load, media stall/recovery via existing `PlaybackEvents`, and automatic renderer flushes).
- Emit one concise `smart speed` summary line per stretch of playing (on pause, episode end, replace, or stop) reporting engine mode, total silence trimmed (seconds), cut count, buffer underruns, auto-flushes, and fallback count if any.

## Testing Decisions

Tests drive external behavior at high seams—verifying decoded/trimmed audio output, timeline accuracy, HTTP streaming edge cases, and engine-switching decisions rather than private helper internals.

**Seams (reusing existing ones, adding minimal protocol boundaries for deterministic Swift testing):**

1. **`AppTests` (existing macOS Swift unit-test target, zero `UIKit` / `Capacitor` / `AVAudioSession` imports):**
   - **End-to-end streaming PCM engine seam**: Drive the full streaming pipeline (`HTTP byte source → decoder → lookahead silence trimmer → Voice Boost → timeline map → sample-buffer feeder`) against real synthetic MP3, M4A, and CAF fixtures (containing known speech bursts and silent gaps) delivered both from local file URLs and via an in-process faked/loopback HTTP transport (simulating chunked delivery, HTTP `Range`, non-Range hosts, redirects, mid-stream stalls/errors, and non-optimized M4A). Capture emitted `CMSampleBuffer`s, rate/seek/flush calls, and boundary observers through a thin `SampleBufferSink` boundary wrapping `AVSampleBufferAudioRenderer` + `AVSampleBufferRenderSynchronizer`.
   - **Dual-engine switching seam**: Unit-test the pure-Swift engine-routing coordinator against lightweight fake engine conformers covering Smart Speed on/off selection, mid-episode live toggle handoff at exact position (both playing and paused), HLS / unsupported-format automatic fallback to `AVQueuePlayer`, stream-to-download swaps, and queue advancement.
2. **On-device iPhone check (existing TestFlight phone-check process):**
   - Real hardware listening and **Playback log** verification on the owner's iPhone for behaviors macOS unit tests cannot simulate: hardware `AVSampleBufferAudioRenderer` audio quality and `.timeDomain` speed scaling, locked/background playback, Bluetooth/speaker route changes, interruptions, and real podcast feeds.

**Prior art:** Existing pure-Swift `AppTests` suites for **Voice Boost** DSP, **Embedded chapters** (synthetic MP3 & M4A fixtures), `Place`, `Recovery`, `Interruptions`, and `SmartSpeedController`, plus the existing on-device TestFlight check workflow.

**Key behaviors to verify:**

- **Lookahead trimmer & Voice Boost**:
  - Brief pauses shorter than `200 ms × baseSpeed` pass through untouched; sustained silences are shortened to the expected head + guard length with every speech frame preserved and zero speech clipping.
  - Cut boundaries have smooth crossfade ramps (no abrupt full-scale step discontinuities) across both mono and stereo streams.
  - Enabling **Voice Boost** lifts quiet speech and caps peaks below clipping on the trimmed output; disabling **Voice Boost** leaves speech samples bit-identical.
- **Exact timeline mapping & EOF**:
  - Mapping `renderTime → mediaTime` stays exact across multiple trimmed silences, pauses, resumes, and speed changes (zero accumulated drift).
  - Seeking forward/backward resets the timeline map and resumes at the expected episode timestamp without replaying trimmed audio.
  - End-of-episode boundary time matches the exact final emitted sample (including trailing silence flush).
- **Streaming & local decoding**:
  - Local downloaded MP3/M4A/CAF fixtures decode, trim, seek, and finish accurately offline.
  - Chunked HTTP streams begin emitting PCM after initial bytes arrive without waiting for EOF; pausing/rewinding hits the local byte cache with no extra HTTP requests; forward seeks issue HTTP `Range` requests; non-Range hosts, transient HTTP errors, and non-optimized M4A / HLS inputs degrade or fall back cleanly without crashing.
- **Dual-engine coordination & cleanup**:
  - Smart Speed off selects `AVQueuePlayer` with zero sample-buffer engine instantiation; Smart Speed on selects the sample-buffer engine.
  - Toggling Smart Speed mid-play hands off at exact media position while staying playing; toggling while paused hands off without starting playback.
  - Unsupported-format fallback switches to `AVQueuePlayer` once for that load and logs a sanitized reason without leaking URLs.
  - Temporary stream cache files are protected, excluded from backup, and deleted on switch/stop.
- **On-device TestFlight verification**:
  - Audibly smooth, click-free, gap-free silence trimming on streamed MP3 and M4A podcasts, downloaded episodes offline, and **Preview episodes** at `1.0×`, `1.15×`, `1.5×`, and `2.0×`–`3.0×`, both with and without **Voice Boost**.
  - Accurate elapsed position, pause/resume, skip back/forward, chapter jumps, locked Bluetooth & speaker playback, route changes, phone-call/alarm interruptions, queue auto-advance across differing sample rates, and clean **Playback log** output with measurable trimmed seconds.

## Out of Scope

- **JavaScript, React UI, or Capacitor bridge changes**: Existing Now Playing toggles, local persistence, and `setAudioEffects` bridge commands already cover all user controls.
- **Custom silence aggressiveness sliders, per-podcast overrides, or "total time saved" UI counters**: Fixed well-tuned defaults only (with summary stats in the **Playback log** only).
- **Third-party audio decoding or playback frameworks** (e.g., FFmpeg, Bass, SoundTouch, SPM audio libraries): Apple built-in frameworks only (`AVFoundation`, `AudioToolbox`, `CoreMedia`, `Accelerate`, `Synchronization`).
- **Custom HLS demuxing or adaptive playlist decoding**: HLS streams fall back silently to `AVQueuePlayer`.
- **Dedicated AirPlay 2 multi-room Smart Speed guarantees**: Rely on `AVSampleBufferAudioRenderer`'s standard system routing and fall back gracefully if a route forces a flush or failure.
- **Overlapping silence time-compression (WSOLA on room tone)**: Initial implementation trims excess silence with cosine crossfades; optional room-tone time-compression can be tuned later if on-device listening shows abrupt room-tone shifts on noisy recordings.
- **Web app support**: Retired per ADR 3.

## Further Notes

- **Concurrency & real-time discipline**: Keep `AVSampleBufferAudioRenderer`, `AudioFileStream`, `AudioConverter`, the lookahead trimmer, and `VoiceBoostProcessor` serialized on a dedicated background queue, and keep all `QueuePlayer` state transitions on the main actor. Never block the main actor waiting on network or disk I/O. Guard every async callback with a monotonic load/seek generation token so stale buffers or network completions are discarded immediately.
- **Xcode project registration**: Every new Swift source and macOS unit-test file must be registered cleanly in `project.pbxproj` (app target and `AppTests` target as appropriate, keeping macOS-testable files free of `UIKit`, `Capacitor`, and `AVAudioSession` imports) and pass CI's macOS `xcodebuild test` and iOS compile checks.
- **Privacy manifest**: Avoid adding any Apple Required Reason APIs (no `UserDefaults`, file-timestamp stat APIs, or disk-space queries) so no new privacy manifest declarations are introduced.
- **Documentation updates**: When implementation lands and is verified on the owner's iPhone, update the **Smart Speed** glossary entry in `CONTEXT.md` and record real-device measurements (startup latency, trimmed seconds, CPU/battery feel, route-change/auto-flush behavior) in the native audio notes.
