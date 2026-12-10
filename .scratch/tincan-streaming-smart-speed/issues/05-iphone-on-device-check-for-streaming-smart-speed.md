# 05: On-device iPhone check for Streaming Smart Speed

**What to build:** Nothing is built unless real-device listening uncovers a bug or tuning issue. The owner installs the TestFlight build containing tickets 01–04 on their iPhone, verifies streaming and downloaded **Smart Speed** (alone and with **Voice Boost**) across real podcast feeds, locked playback, Bluetooth and speaker output, route changes, interruptions, queue advancement, and **Preview episodes**, and copies the **Playback log** from Settings to confirm measurable time trimmed and clean diagnostics. (Spec: "Testing Decisions — On-device iPhone check", stories 1–32.)

**Blocked by:** 04: Retire superseded AVPlayer Smart Speed experiments, add Playback log telemetry, and update glossary

**Status:** ready-for-human

**Read first:** `docs/iphone/phone-checks.md` and "Guiding the owner" in `docs/agents/issue-tracker.md` (one step per message).

Streaming and audible quality:

- [ ] On a streamed MP3 interview podcast with natural pauses, turning **Smart Speed** on starts promptly (~1–2 s) and shortens sustained pauses smoothly with no clicks, pops, gaps, or stutters and crisp unclipped word onsets
- [ ] On a streamed M4A/AAC podcast (if available in subscriptions or previews), **Smart Speed** streams cleanly or falls back silently to standard playback without breaking audio
- [ ] **Smart Speed** sounds natural and pitch-accurate at `1.0×`, `1.15×`, `1.5×`, and `2.0×`–`3.0×`, both with **Voice Boost** off and with **Voice Boost** on
- [ ] Toggling **Smart Speed** on or off mid-play hands off smoothly at the exact current place without restarting or replaying trimmed audio; toggling while paused stays paused

Exact timeline, seeking, downloads, and previews:

- [ ] After listening for several minutes with **Smart Speed** trimming silence, the elapsed time, scrubber, and Lock Screen position match the real place heard, and pausing/resuming never replays trimmed dead air
- [ ] Skipping back, skipping forward into unbuffered audio, scrubbing, and jumping between **Chapters** (including **Embedded chapters**) land accurately and reuse cached audio on backward skips
- [ ] On a locally downloaded episode (including offline in airplane mode), **Smart Speed** and **Voice Boost** play, seek, and finish cleanly
- [ ] On an ephemeral **Preview episode**, **Smart Speed** streams cleanly without saving **Listening state**

Locked playback, route changes, interruptions, and queue:

- [ ] Locking the iPhone on both the phone speaker and Bluetooth headphones keeps **Smart Speed** streaming cleanly and advances automatically into the next queued episode (carrying **Smart Speed** and **Voice Boost** over, including across episodes with different formats)
- [ ] Switching output routes (speaker ↔ Bluetooth) and handling an interruption (call, alarm, or Siri/navigation prompt) recover cleanly without stalling or unexpected playback
- [ ] Turning both **Smart Speed** and **Voice Boost** off returns cleanly to untouched standard playback

Playback log and recording:

- [ ] Copying the **Playback log** from Settings shows clean engine selection, measurable trimmed seconds and cut counts in the `smart speed` summary line, zero episode URLs, and no per-silence log spam
- [ ] Measured results (build number, episodes tested, startup feel, trimmed seconds, audible impressions, and any follow-up tuning notes) are recorded under a `## Comments` heading in this file and in `docs/iphone/native-audio.md`
- [ ] Any defect or tuning follow-up discovered is written up as a new ticket
