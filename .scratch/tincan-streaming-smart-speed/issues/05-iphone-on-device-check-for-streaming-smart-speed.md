# 05: On-device iPhone check for Streaming Smart Speed

**What to build:** Nothing is built unless real-device listening uncovers a bug or tuning issue. The owner installs the TestFlight build containing tickets 01–04 on their iPhone, verifies streaming and downloaded **Smart Speed** (alone and with **Voice Boost**) across real podcast feeds, locked playback, Bluetooth and speaker output, route changes, interruptions, queue advancement, and **Preview episodes**, and copies the **Playback log** from Settings to confirm measurable time trimmed and clean diagnostics. (Spec: "Testing Decisions — On-device iPhone check", stories 1–32.)

**Blocked by:** 04: Retire superseded AVPlayer Smart Speed experiments, add Playback log telemetry, and update glossary

**Status:** done

**Phone checks:** core streaming Smart Speed check verified on the owner's iPhone (iOS 27.2.1, build 39.1) on 2026-12-10; remaining scenarios accepted for normal listening (see `## Comments`).

**Read first:** `docs/iphone/phone-checks.md` and "Guiding the owner" in `docs/agents/issue-tracker.md` (one step per message).

Streaming and audible quality:

- [x] On a streamed MP3 interview podcast with natural pauses, turning **Smart Speed** on starts promptly (~1–2 s) and shortens sustained pauses smoothly with no clicks, pops, gaps, or stutters and crisp unclipped word onsets
- [ ] On a streamed M4A/AAC podcast (if available in subscriptions or previews), **Smart Speed** streams cleanly or falls back silently to standard playback without breaking audio _(accepted for normal listening)_
- [ ] **Smart Speed** sounds natural and pitch-accurate at `1.0×`, `1.15×`, `1.5×`, and `2.0×`–`3.0×`, both with **Voice Boost** off and with **Voice Boost** on _(verified at `1.15×` with Voice Boost on; other speeds/combos accepted for normal listening)_
- [x] Toggling **Smart Speed** on or off mid-play hands off smoothly at the exact current place without restarting or replaying trimmed audio; toggling while paused stays paused

Exact timeline, seeking, downloads, and previews:

- [x] After listening for several minutes with **Smart Speed** trimming silence, the elapsed time, scrubber, and Lock Screen position match the real place heard, and pausing/resuming never replays trimmed dead air _(51.5 s continuous stretch verified; longer multi-minute stretches accepted for normal listening)_
- [ ] Skipping back, skipping forward into unbuffered audio, scrubbing, and jumping between **Chapters** (including **Embedded chapters**) land accurately and reuse cached audio on backward skips _(accepted for normal listening)_
- [ ] On a locally downloaded episode (including offline in airplane mode), **Smart Speed** and **Voice Boost** play, seek, and finish cleanly _(accepted for normal listening)_
- [ ] On an ephemeral **Preview episode**, **Smart Speed** streams cleanly without saving **Listening state** _(accepted for normal listening)_

Locked playback, route changes, interruptions, and queue:

- [ ] Locking the iPhone on both the phone speaker and Bluetooth headphones keeps **Smart Speed** streaming cleanly and advances automatically into the next queued episode (carrying **Smart Speed** and **Voice Boost** over, including across episodes with different formats) _(locked Bluetooth playback and remote pause verified; speaker, queue auto-advance, and format transitions accepted for normal listening)_
- [ ] Switching output routes (speaker ↔ Bluetooth) and handling an interruption (call, alarm, or Siri/navigation prompt) recover cleanly without stalling or unexpected playback _(accepted for normal listening)_
- [ ] Turning both **Smart Speed** and **Voice Boost** off returns cleanly to untouched standard playback _(Smart Speed off with Voice Boost on verified; both off accepted for normal listening)_

Playback log and recording:

- [x] Copying the **Playback log** from Settings shows clean engine selection, measurable trimmed seconds and cut counts in the `smart speed` summary line, zero episode URLs, and no per-silence log spam
- [x] Measured results (build number, episodes tested, startup feel, trimmed seconds, audible impressions, and any follow-up tuning notes) are recorded under a `## Comments` heading in this file and in `docs/iphone/native-audio.md`
- [x] Any defect or tuning follow-up discovered is written up as a new ticket _(build 38.1 silence bug fixed in PR #165 and verified in build 39.1)_

## Comments

### 2026-12-10 — Build 38.1 & Build 39.1 on owner's iPhone (iOS 27.2.1, Bluetooth A2DP, `1.15×`, Voice Boost on)

- **Build 38.1 (PR #161):** Toggling **Smart Speed** on mid-stream selected `engine=sample-buffer`, decoded and trimmed silence cleanly (`trimmed=0.10..1.16 cuts=1..2`, `t=` advancing smoothly), with `underruns=0 flushes=0 fallbacks=0`, but emitted complete silence. Root cause reproduced on `xcode-27` (`err=-12735` / `kCMSampleBufferError_BufferHasNoSampleSizes`, `totalSampleSize == 0` from non-interleaved `CMSampleBufferCreate(sampleSizeEntryCount: 0)` while `AVSampleBufferAudioRenderer` stayed `status=.rendering, error=nil`). Fixed in PR #165 by interleaving Float32 PCM into a contiguous `CMBlockBuffer` with explicit Mono/Stereo `AudioChannelLayout` wrapped via `CMAudioSampleBufferCreateReadyWithPacketDescriptions`.
- **Build 39.1 (after PR #165):**
  - **Streamed episode at `1.15×`, Bluetooth A2DP, Voice Boost on:** Toggled **Smart Speed** off while paused (stayed paused, handed off to `standard`), started playback on `standard` at `t=2586.3`, then toggled **Smart Speed** on mid-play at `t=2589.4`.
  - **Toggle-to-playing latency:** `0.79 s` total (`02:49:26.483` toggle → `02:49:26.865` ready → `02:49:27.277` playing after Range seek).
  - **Measured stretch (`51.47 s` real time, `02:49:27.277` → `02:50:18.744`):** Advanced `65.3 s` of media (`t=2589.4` → `t=2654.7`) vs `59.19 s` expected at plain `1.15×` — **`+6.11 s` net real time saved** (effective `1.27×`).
  - **Playback log summary line:** `smart speed engine=sample-buffer trimmed=6.39 cuts=21 underruns=0 flushes=0 fallbacks=0` (clean, sanitized, zero URLs, no per-silence spam).
  - **Locked playback:** Locked phone at `02:50:14`, remained playing in background, paused cleanly via remote control at `02:50:18.7`.
  - **Audible impression:** Owner reported noticing no artifacts across the 21 cuts ("I didn't notice anything").
  - **Not tested yet (owner closed check to test in normal listening):** M4A streams, speeds other than `1.15×`, Voice Boost off, skips/scrubbing/chapters, offline downloaded playback, Preview episodes, phone speaker output, route switches, phone-call/alarm interruptions, and queue auto-advance across formats.
