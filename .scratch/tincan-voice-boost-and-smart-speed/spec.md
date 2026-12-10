# TinCan: Voice Boost and Smart Speed

Status: ready-for-agent

Vocabulary: see `CONTEXT.md` (**iPhone app**, **Listening state**, **Listening change**, **Playback log**, **Preview episode**).

Respects ADR 2 (the **iPhone app** is a Capacitor shell with our own native Swift audio; native code never waits for JavaScript) and ADR 3 (the **iPhone app** is the only client).

## Problem Statement

Podcast audio varies wildly in production quality. Some shows or guests are recorded much quieter than others, forcing me to crank the volume up on walks or in noisy environments and then scramble to turn it down when a louder host, intro, or ad plays. At the same time, many podcasts have long pauses, dead air, and slow conversational gaps that drag out episodes even when I raise the playback speed—and raising the global playback speed high enough to breeze past silence makes normal speech uncomfortably fast.

Today, TinCan gives me a single playback speed slider (0.5× to 3.0×) and raw unprocessed audio straight from the publisher. I have no way to level quiet speech for clear listening or automatically tighten long silences without speeding up spoken words.

## Solution

Add two independent, native Swift audio enhancements to the **iPhone app**—**Voice Boost** and **Smart Speed**—built entirely on Apple's built-in audio frameworks (`AVFoundation`, `AudioToolbox`, `MediaToolbox`, and `Accelerate`) with zero third-party dependencies:

- **Voice Boost**: real-time spoken-audio equalization, dynamic range compression, and peak limiting that lifts quiet voices, cuts low-end rumble, and caps sudden loud peaks so episodes sound consistent and intelligible without constant volume adjustments.
- **Smart Speed**: real-time silence detection that temporarily accelerates playback through sustained silent gaps and snaps immediately back to my chosen playback speed the moment speech resumes—saving time without making voices sound rushed.
- Both controls live right alongside the playback speed slider in Now Playing, default to off, persist on the device across launches, take effect immediately while listening (including while the phone is locked and as the queue advances), and apply cleanly to streamed episodes, downloaded episodes, and **Preview episodes**.

## Language

New terms, used throughout (and added to `CONTEXT.md` when built):

- **Voice Boost**: Real-time native audio processing (rumble filtering, speech-presence EQ, dynamic range compression, and peak limiting) that makes quiet voices clearer and keeps volume consistent across speakers and shows.
- **Smart Speed**: Real-time native silence shortening that detects sustained silent gaps during playback, temporarily raises playback rate across the silence, and immediately returns to the listener's chosen speed when speech resumes.

## User Stories

### Controls and discoverability

1. As the owner, I want Voice Boost and Smart Speed toggles inside the playback speed panel in Now Playing, so that all audio-shaping controls live in one predictable place without cluttering the main player screen.
2. As the owner, I want both Voice Boost and Smart Speed to default to off after upgrading, so that TinCan sounds exactly as it did before until I opt in.
3. As the owner, I want to turn Voice Boost and Smart Speed on or off independently of each other, so that I can use either enhancement alone or both together.
4. As the owner, I want a clear visual indication on the speed control button in Now Playing when Voice Boost or Smart Speed is enabled, so that I can tell at a glance that audio processing is active without opening the panel.
5. As the owner, I want toggling Voice Boost or Smart Speed while an episode is playing to take effect immediately without stopping playback, seeking, or causing an audible drop, so that I can hear the difference live.
6. As the owner, I want toggling Voice Boost or Smart Speed while paused to take effect as soon as I resume playback, without unexpectedly starting playback while paused.
7. As the owner, I want my Voice Boost and Smart Speed choices to be accessible with clear switch/pressed semantics and descriptive labels for assistive technology, so that the controls match the rest of the app's accessibility standards.

### Device persistence and reconnect

8. As the owner, I want my Voice Boost and Smart Speed choices saved on my iPhone across app launches, so that I do not have to re-enable them every time I open TinCan.
9. As the owner, I want native audio to receive my saved Voice Boost and Smart Speed choices automatically when the app connects on launch, so that playback starts with my settings already active.
10. As the owner, I want Voice Boost and Smart Speed to keep working seamlessly if iOS terminates and reloads the web view process while audio plays in the background, so that a page reload never resets active audio effects.
11. As the owner, I want my Voice Boost and Smart Speed settings to remain strictly local to my iPhone (like playback speed and skip intervals), so that toggling them requires no network connection and creates no backend traffic.

### Voice Boost listening experience

12. As the owner, I want Voice Boost to raise quiet speakers and softly recorded episodes closer to normal listening loudness, so that I can understand podcasts in noisy environments without maxing out my phone's volume.
13. As the owner, I want Voice Boost to filter out low-frequency rumble and gently enhance speech-clarity frequencies, so that voices cut through background noise cleanly.
14. As the owner, I want Voice Boost to limit loud peaks, intros, and sudden laughter below clipping, so that boosting quiet voices never produces harsh distortion or painful volume spikes.
15. As the owner, I want turning Voice Boost off to bypass all EQ, compression, and gain immediately, so that I get completely unmodified publisher audio whenever it is off.

### Smart Speed listening experience

16. As the owner, I want Smart Speed to detect sustained silent gaps (longer than brief natural pauses between words) and smoothly speed playback through them, so that dead air shrinks without clipping normal speech cadence.
17. As the owner, I want Smart Speed to return immediately to my chosen playback speed the instant speech resumes, so that the first syllable of a sentence is never rushed or garbled.
18. As the owner, I want Smart Speed to work at any base playback speed I select (from 0.5× up to 3.0×), always respecting the player's maximum speed limit and the audio file's fast-forward capability, so that playback never stalls or exceeds what AVFoundation supports.
19. As the owner, I want Smart Speed to keep voices at natural pitch during rate transitions, so that speech never sounds warbled or chipmunk-like.
20. As the owner, I want changing the playback speed slider while Smart Speed is on to update the base speed immediately and recalculate Smart Speed's boosted ceiling from the new base speed, so that speed adjustments feel natural.
21. As the owner, I want Smart Speed to reset immediately to my base speed whenever I pause, seek, skip back or forward, or switch chapters, so that I always resume or land at my expected speed.
22. As the owner, I want the Now Playing speed display and the Lock Screen playback rate to keep showing my chosen base speed rather than flickering during brief silence boosts, while the elapsed position stays accurate, so that the UI stays calm and predictable.

### Background playback, queue, interruptions, and episode sources

23. As the owner, I want both Voice Boost and Smart Speed to continue running natively while my iPhone is locked and JavaScript is suspended, so that audio enhancement works identically in my pocket or on Bluetooth headphones.
24. As the owner, I want both Voice Boost and Smart Speed to carry over automatically when native playback advances to the next queued episode (including a pre-fetched file ahead) while the phone is locked, so that I never lose my settings between episodes.
25. As the owner, I want both Voice Boost and Smart Speed to work identically on streamed episodes, locally downloaded episodes, and ephemeral **Preview episodes**, so that every audio source behaves consistently.
26. As the owner, I want Voice Boost and Smart Speed to survive switching from a stream to a downloaded copy (or vice versa) and recovering after a transient network error, so that audio enhancement does not silently vanish mid-episode.
27. As the owner, I want Smart Speed and Voice Boost to behave cleanly across audio interruptions (phone calls, alarms, navigation prompts, Bluetooth disconnects/reconnects) and never accidentally resume a paused episode when an audio buffer flushes, so that interruption handling remains rock-solid.
28. As the owner, I want **Listening state**, **Listening changes**, chapter boundaries, and end-of-episode detection to remain accurate while Smart Speed is active, so that syncing and queue advancement are never disrupted.

### Reliability, safety, and diagnostics

29. As the owner, I want leaving both Voice Boost and Smart Speed off to attach no audio processing tap at all, so that the default playback path has zero added overhead or risk.
30. As the owner, I want an episode whose stream format does not support audio tap attachment (such as an HLS stream) to fall back silently to normal unprocessed playback rather than failing to play, so that audio effects can never break playback of a show.
31. As the owner, I want Voice Boost and Smart Speed state changes and any tap-attachment failure recorded cleanly in the **Playback log**—without logging episode URLs and without flooding the log on every silence transition—so that I can diagnose playback issues from Settings if anything goes wrong.

## Implementation Decisions

### Decided without discussion

These calls fill in details left open in the conversation; each is small and easy to revise:

- **Control placement**: Voice Boost and Smart Speed live inside the expandable speed panel in Now Playing (right below the speed slider and 1× reset button), rather than adding extra buttons to the main Now Playing row or moving them to Settings. When either effect is on, the speed toggle button shows a compact visual indicator (e.g., an active accent dot or badge) while keeping its numeric width stable.
- **No intensity sliders or presets**: Both Voice Boost and Smart Speed are simple on/off toggles tuned to sensible podcast defaults. Per-show overrides and fine-grained tuning sliders are deferred to keep the UI minimal.
- **Smart Speed architecture**: Use `MTAudioProcessingTap` on the existing `AVQueuePlayer` items (rate-modulated Smart Speed) rather than replacing `AVQueuePlayer` with `AVAudioEngine`. This preserves all existing streaming, byte-range buffering, seeking, pre-fetching, download fallback, interruption handling, and Lock Screen behavior (respecting ADR 2).
- **Smart Speed tuning defaults**:
  - Silence entry threshold: `-40 dBFS` RMS.
  - Speech exit threshold (hysteresis): `-35 dBFS` RMS, preventing rapid oscillation on room tone.
  - Sustained silence debounce before boosting: `220 ms` of consecutive silent audio so natural intra-sentence pauses remain untouched.
  - Speech return delay: `0 ms` (immediate snap-back to base speed on the first speech buffer).
  - Re-entry cooldown after speech return: `150 ms` so breathy speech does not chatter.
  - Silence boost multiplier: `1.8×` the listener's base speed, capped at `3.0×` (or `2.0×` when the loaded item reports `canPlayFastForward == false`, matching documented AVFoundation limits). If the base speed is already at or above the cap, no rate change is applied.
- **Voice Boost DSP defaults**:
  - High-pass filter at `85 Hz` to remove rumble and handling noise.
  - Gentle speech-presence peaking boost around `2.8 kHz` (`+2.5 dB`, moderate Q ~`1.0`) for intelligibility.
  - Dynamic range compressor tuned for voice (threshold `-24 dB`, head room `10 dB` / ~`3.5:1` effective compression, attack `10 ms`, release `150 ms`, makeup gain `+5 dB`).
  - Peak limiter with ceiling around `-1.0 dBFS` (`7 ms` attack, `50 ms` decay) to guarantee zero clipping.
- **Zero overhead when both are off**: When both Voice Boost and Smart Speed are disabled, no `AVAudioMix` / `MTAudioProcessingTap` is attached to player items; toggling both off clears the loaded item's `audioMix` to `nil`.

### Client settings, player state, and UI

- **Local settings module**: Extend device player settings alongside playback speed and skip intervals with stored boolean helpers for `voiceBoost` and `smartSpeed` (defaulting to `false`, tolerating unavailable storage cleanly).
- **Player state and interface**:
  - Extend `PlayerState` with `voiceBoost: boolean` and `smartSpeed: boolean` (present on both unloaded and loaded states, just like `speed` and `skip`).
  - Extend `Player` with `setVoiceBoost(enabled: boolean)` and `setSmartSpeed(enabled: boolean)` (or a single `setAudioEffects({ voiceBoost, smartSpeed })` method—keeping individual toggle methods on `Player` matches `setSpeed` / `setSkip` cleanly).
- **Now Playing screen**:
  - Inside the expandable speed controls panel, render two labeled toggle controls (`Voice Boost` and `Smart Speed`) with accessible switch/pressed states and concise one-line hints if helpful.
  - Keep the speed readout showing the listener's chosen base speed (`1.00×`, `1.25×`, etc.), with a subtle active-effects indicator when either toggle is on.
  - Controls remain usable whether playing or paused (and on **Preview episodes** too).

### Native bridge contract

- **Bridge interface**:
  - Add a `setAudioEffects` command to the `NativeAudio` interface accepting `{ command, voiceBoost, smartSpeed }` and returning `Promise<NativeAudioState>`.
  - Follows the existing `Command` ordering, window-ownership, and refusal rules (`AudioCommands`): commands run sequentially on the main queue, reject with `INVALID` if required booleans are missing, and reject with `REPLACED` if sent by a superseded window.
- **iPhone player sync**:
  - When `createIphonePlayer` connects to native audio on launch or page reload, send the stored `voiceBoost` and `smartSpeed` settings to native audio alongside `setSpeed` and `setSkip`.
  - On toggle, update local state and storage immediately for responsive UI, send `setAudioEffects` to native audio, and log a sanitized refusal line if the command fails (matching `setSpeed`).
  - Native audio holds the active `voiceBoost` and `smartSpeed` settings on the shared player instance so they outlast page reloads and window disconnects.

### Native Swift audio processing architecture

To keep logic unit-testable on macOS (without UIKit, Capacitor, or `AVAudioSession`) and real-time safe on iOS, split the native implementation into three clearly bounded modules plus thin integration in the queue player:

1. **Voice Boost DSP module (pure macOS + iOS `AudioToolbox` / `Accelerate`)**:
   - Encapsulates an Apple Audio Unit processing chain (`NBandEQ` → `DynamicsProcessor` → `PeakLimiter`) operating on non-interleaved 32-bit float PCM buffers.
   - Lifecycle: `prepare(sampleRate:channelCount:maxFrames:)` initializes and configures the Audio Units once before audio renders; `reset()` clears filter/compressor state on seeks or episode switches; `process(bufferList:frameCount:)` runs in place with zero heap allocations, zero locks, and zero Objective-C/main-actor calls.
   - Supports clean bypass (no-op) when Voice Boost is disabled while the tap remains attached for Smart Speed.
   - Guards against non-finite samples and clamps output safely so malformed streams cannot emit NaN or full-scale noise.

2. **Smart Speed controller module (pure macOS + iOS `Foundation` / `Accelerate`)**:
   - Pure state machine + `vDSP` RMS/dBFS measurement function taking a PCM buffer (or measured dBFS + buffer duration in seconds) and returning whether silence-boost should be active and what target playback rate to apply given `(baseSpeed, maxAllowedSpeed)`.
   - Handles silence threshold, speech hysteresis, sustained-silence debounce (`220 ms`), instant speech return (`0 ms`), post-speech cooldown (`150 ms`), rate cap clamping, and explicit `reset()` on pause, seek, skip, speed change, episode change, or disable.
   - Emits transitions only when the desired effective rate actually changes (never spamming main-queue dispatches on every render buffer).

3. **Audio processing tap module (iOS/macOS `AVFoundation` / `MediaToolbox`)**:
   - Wraps `MTAudioProcessingTap` creation, unretained/retained context lifetime management (properly balanced `init`/`finalize` callbacks so contexts never leak and never dangle after item deallocation), and `AVMutableAudioMix` construction for an `AVPlayerItem`'s audio track.
   - Shares lock-free atomic configuration state (`voiceBoostEnabled`, `smartSpeedEnabled`) between the main actor and the Core Audio render thread so toggling either feature takes effect on the very next audio buffer without recreating the tap.
   - In the `process` callback:
     1. Calls `MTAudioProcessingTapGetSourceAudio` to obtain decoded PCM frames.
     2. If Smart Speed is enabled, computes buffer RMS loudness via `Accelerate` and feeds the Smart Speed state machine; if its target rate state transitions, dispatches a single lightweight main-queue callback carrying the tap's item generation token.
     3. If Voice Boost is enabled, runs the Voice Boost Audio Unit chain in place on the buffer list.
   - Graceful degradation: if a player item has no compatible audio track or tap creation fails (e.g., HLS stream), leaves `audioMix` unset and reports a single failure outcome so playback continues uninterrupted.

4. **Queue player and Lock Screen integration**:
   - Store `voiceBoost` and `smartSpeed` flags on the shared native queue player.
   - When an item becomes ready (including loaded items, downloaded copies, and pre-fetched next items once promoted to the loaded item) and at least one effect is enabled, load its audio tracks asynchronously off the main thread, build and assign its `AVAudioMix`, and check item generation before attaching so stale async results are discarded.
   - When `setAudioEffects` is called:
     - Update the atomic flags immediately.
     - If at least one effect is now on and the loaded item has no tap yet, attach it asynchronously without pausing playback.
     - If both effects are now off, clear `file.audioMix = nil` and reset Smart Speed so `player.rate` immediately returns to `baseSpeed` (if currently playing).
     - Record one concise line in the **Playback log** (`audio effects voiceBoost=true/false smartSpeed=true/false`).
   - Effective playback rate handling:
     - Keep `speed` as the listener's base speed and `player.defaultRate = speed`.
     - When Smart Speed signals a transition for the currently loaded item (matched by load generation number), and `loaded.isTold == true`, the player is not paused/seeking/interrupted, and `player.rate != 0`, apply the effective rate (`boosted` or `baseSpeed`) to `player.rate`.
     - Never set a non-zero `player.rate` when paused or stopped.
     - Reset Smart Speed state on `pause`, `halt`, `seek`, `move`, `setSpeed`, `stop`, episode end/switch, interruption begin, and when toggling Smart Speed off.
   - Lock Screen (`MPNowPlayingInfoCenter`): continue reporting the listener's base `speed` as the Now Playing playback rate while playing (so the Lock Screen does not jitter), letting existing position drift synchronization keep elapsed time accurate.

## Testing Decisions

Tests drive behavior at external seams and verify audible/numerical outputs, state transitions, UI accessibility, and native bridge contracts—never internal helper details.

**Seams (all existing ones):**

1. **Client UI + Native Bridge seam**: Full `App` rendered over `FakeNativeBridge` / `FakeNativeAudio` (prior art: the iPhone playback and settings test suites). Extend `FakeNativeAudio` to record `voiceBoost` and `smartSpeed` received via `setAudioEffects`.
2. **Native Swift seam (`AppTests` on macOS)**: Pure Swift unit tests compiling on macOS with `Foundation`, `Accelerate`, `AudioToolbox`, and `AVFoundation` (prior art: `ChapterReaderTests`, `PlaceTests`, `RecoveryTests`, `InterruptionsTests`).
3. **On-device iPhone check (TestFlight)**: Real-device listening verification per TinCan's phone-check process for `MTAudioProcessingTap` + `AVQueuePlayer` behavior that macOS unit tests cannot exercise.

**Key behaviors to verify:**

- **Client UI, persistence, and bridge sync**:
  - Voice Boost and Smart Speed default to off on a fresh device and appear inside Now Playing's speed panel.
  - Toggling either control updates its accessible state immediately, persists across full app reload/remount, displays the active indicator on the speed button, and sends `setAudioEffects` with the updated booleans to `FakeNativeAudio`.
  - On launch/reconnect, persisted non-default settings are synced automatically to `FakeNativeAudio`.
  - Toggling either control while paused does not start playback; toggling while playing does not pause or reload the episode; works on **Preview episodes** as well.
  - If `setAudioEffects` is rejected by native code, the failure is recorded cleanly in the **Playback log** without crashing the UI or leaking URLs.
- **Voice Boost DSP (`AppTests` on macOS)**:
  - Feeding a synthetic low-level speech-band sine/voiced signal (`-30 dBFS` at ~1–3 kHz) produces a measurable RMS gain increase when Voice Boost is enabled and bit-identical output when bypassed.
  - Feeding a high-level signal (`0 dBFS` peaks) stays limited below clipping (no samples exceeding `1.0`, no NaN/Inf).
  - Feeding low-frequency rumble (`40 Hz`) is attenuated relative to mid-band speech frequencies.
  - `reset()` clears compressor/filter state cleanly without producing NaNs or spikes on the next buffer.
- **Smart Speed controller (`AppTests` on macOS)**:
  - Brief silence shorter than the debounce window (`< 220 ms`) does not trigger boost.
  - Sustained silence (`>= 220 ms`) below `-40 dBFS` triggers boost to `min(baseSpeed * 1.8, maxAllowedSpeed)`.
  - Speech onset above `-35 dBFS` snaps immediately back to `baseSpeed` on the first speech buffer.
  - Signals between `-40 dBFS` and `-35 dBFS` respect hysteresis and do not rapidly flap.
  - Post-speech cooldown prevents immediate re-boost during short gaps right after speech starts.
  - Respects speed caps (`3.0×` normally, `2.0×` when fast-forward capability is false; no boost when base speed already meets cap).
  - `reset()` immediately clears boosted state and silence timers; changing base speed updates boosted/normal rates consistently.
  - Pure `vDSP` RMS calculation matches expected dBFS values for digital silence (`0.0`), known-amplitude sine waves, and multi-channel buffers.
- **Tap attachment integration (`AppTests` on macOS, if feasible with local fixture)**:
  - Creating an audio mix for a synthetic local audio file succeeds cleanly and releases its context without leaks when torn down; missing/empty tracks degrade gracefully without crashing.
- **On-device phone check (TestFlight)**:
  - Audible verification of Voice Boost on a quiet podcast and a loud/well-mastered podcast (clearer voices, no distortion/clipping).
  - Audible verification of Smart Speed on an interview podcast with natural pauses (tightened dead air, clean word onsets without clipping first syllables).
  - Both features continue working while the iPhone is locked, across Bluetooth output, across automatic queue advancement to the next episode, and across streamed vs. downloaded files.
  - Turning both off restores original audio with zero playback glitches.
  - **Playback log** shows clean effect toggles and no error spam or leaked URLs.

## Out of Scope

- **Replacing `AVQueuePlayer` with `AVAudioEngine`** (frame-splicing / lookahead silence removal): out of scope unless real-device listening later proves rate-modulated Smart Speed feels noticeably laggy.
- **Per-podcast Voice Boost / Smart Speed overrides**: both settings are global per device for now.
- **Custom EQ sliders, Voice Boost strength levels, or Smart Speed aggressiveness settings**: fixed, well-tuned defaults only.
- **"Time saved by Smart Speed" counter or listening statistics**.
- **Syncing Voice Boost / Smart Speed settings across devices via the backend**.
- **HLS live/adaptive streams where `MTAudioProcessingTap` is unsupported by Apple**: degrade gracefully to normal playback rather than adding custom HLS audio decoding.
- **Web app support**: retired per ADR 3.

## Further Notes

- **Real-time thread discipline**: Core Audio's `MTAudioProcessingTap` render callback must never acquire locks that the main thread holds, allocate Swift objects/arrays, write to disk, or log directly. Use atomic flags for toggles, pre-allocated Audio Units configured in `prepare`, and main-queue dispatch strictly on Smart Speed state transitions (not every buffer).
- **Audio Unit cleanup**: Verify `MTAudioProcessingTap`'s `finalize` callback properly balances the retained Swift context (`Unmanaged.passRetained` / `takeRetainedValue`) so no tap context leaks across long listening sessions or rapid episode skipping.
- **`project.pbxproj` registration**: Every new Swift file and macOS unit-test file must be registered in the Xcode project's app and `AppTests` targets respectively, keeping macOS-testable files free of `UIKit`, `Capacitor`, and `AVAudioSession` imports.
- **Suggested order of work** when breaking this spec into tickets under `.scratch/tincan-voice-boost-and-smart-speed/issues/`:
  1. **01 — Native Voice Boost DSP and Smart Speed controller (pure Swift + `AppTests`)**: build and unit-test the Audio Unit Voice Boost processor and `vDSP`-based Smart Speed state machine on macOS.
  2. **02 — `MTAudioProcessingTap` audio mix and `QueuePlayer` / `AudioPlugin` integration**: wire the tap, dynamic attachment/detachment, rate modulation, generation guards, Lock Screen base-rate stability, playback log lines, and `setAudioEffects` plugin method.
  3. **03 — Client persistence, bridge wiring, and Now Playing controls**: add local storage helpers, extend `NativeAudio` / `Player` / `FakeNativeAudio`, add Voice Boost & Smart Speed toggles + indicator to Now Playing, and cover everything in client tests.
  4. **04 — On-device iPhone listening check (TestFlight)**: verify real-world sound quality, lock-screen stability, queue transitions, and playback log on the owner's iPhone, tuning DSP/silence defaults if needed.
