# 04: Retire superseded AVPlayer Smart Speed experiments, add Playback log telemetry, and update glossary

**What to build:** Remove the superseded `AVPlayer` Smart Speed rate-modulation and `MTAudioProcessingTap` extra-pull silence-trimmer experiment code now replaced by the streaming sample-buffer PCM engine, keep the processing tap cleanly focused on standalone **Voice Boost** when **Smart Speed** is off, add concise sanitized `smart speed` summary telemetry to the **Playback log**, and update the **Smart Speed** definition in `CONTEXT.md`. (Spec: "Retire superseded `AVPlayer` Smart Speed experiments", "Playback log telemetry", "Language", stories 30, 32.)

**Blocked by:** 03: Progressive HTTP streaming and seeking for Smart Speed

**Status:** ready-for-agent

**Read first:** The iPhone agent notes (`docs/iphone/README.md`—especially playback log and native audio notes), `CONTEXT.md`, and the Streaming Smart Speed spec.

- [ ] Superseded `AVPlayer` Smart Speed rate-modulation code (boundary transition schedule, rate-boost policy branches, `playImmediately(atRate:)` boost path, rate-gap measurement stats) and the `MTAudioProcessingTap` extra-pull silence-trimmer experiment are removed cleanly from the app and Xcode project targets, leaving zero dead code
- [ ] When **Smart Speed** is off and **Voice Boost** is on, `AVQueuePlayer` continues attaching the simplified `MTAudioProcessingTap` for real-time **Voice Boost** with zero silence-trimming overhead; when both effects are off, no audio mix or tap is attached
- [ ] The **Playback log** records strictly sanitized (`StaticString` / `LogValue`, zero episode URLs, headers, file paths, or raw error strings) engine lifecycle transitions (engine selection and fallback reason once per load, automatic renderer flushes) and one concise `smart speed` summary line per stretch of playing (on pause, episode end, replace, or stop) reporting active engine mode, seconds trimmed, silence cuts, buffer underruns, auto-flushes, and fallback count
- [ ] macOS Swift unit tests in the `AppTests` target verify the updated `smart speed` summary line formatting/counters and confirm standalone **Voice Boost** tap attachment/bypass/finalization still pass with no leaks or regressions
- [ ] `CONTEXT.md` updates the **Smart Speed** glossary entry to describe real-time native silence trimming in decoded audio rather than temporary playback-rate boosts, and native audio docs record the new streaming sample-buffer architecture and how to read the updated `smart speed` log line
- [ ] No new Apple Required Reason APIs are introduced, existing JavaScript and Swift test suites pass, `npm run check` is green, and PR CI checks (Xcode iOS compile and macOS Swift unit tests) are green
