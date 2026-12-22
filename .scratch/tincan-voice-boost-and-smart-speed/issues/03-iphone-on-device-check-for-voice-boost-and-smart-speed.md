# 03: On-device iPhone check for Voice Boost and Smart Speed

**What to build:** Nothing is built unless the listening check uncovers a bug or tuning issue. The owner installs the TestFlight build containing tickets 01 and 02 on their iPhone, verifies **Voice Boost** and **Smart Speed** in real listening (streamed, downloaded, locked, queued, and over Bluetooth), and copies the **Playback log** from Settings to confirm clean diagnostics. (Spec: "Testing Decisions — On-device iPhone check", stories 5, 12–28, 30–31.)

**Blocked by:** 01: Voice Boost end-to-end, 02: Smart Speed end-to-end

**Status:** done

**Read first:** `docs/iphone/phone-checks.md` and "Guiding the owner" in `docs/agents/issue-tracker.md` (one step per message).

Voice Boost:

- [ ] On a quietly recorded episode, turning Voice Boost on noticeably lifts speech clarity and volume immediately without stopping playback or seeking
- [ ] On a loud or music-heavy intro/show, Voice Boost sounds clean with no harsh clipping, distortion, or pumping
- [ ] Turning Voice Boost off restores original unmodified audio immediately with no glitch

Smart Speed:

- [ ] On an interview/conversational episode with natural pauses, turning Smart Speed on tightens sustained silent gaps while keeping spoken word onsets crisp and unclipped
- [ ] Changing playback speed (e.g., 1.0× → 1.5× → 2.0×) while Smart Speed is on feels natural, and the speed readout + Lock Screen stay calmly on the chosen base speed
- [ ] Pausing, skipping back/forward, and seeking while Smart Speed is on resume cleanly at the chosen base speed and never start playback unexpectedly while paused

Locked playback, queue, and sources:

- [ ] With both Voice Boost and Smart Speed on, locking the phone (including over Bluetooth headphones) keeps both effects active and carries them cleanly into the next queued episode when the current one finishes
- [ ] Both effects work on a locally downloaded episode (including offline in airplane mode) and on an ephemeral **Preview episode**
- [ ] Reopening the app after swiping it away preserves the chosen Voice Boost and Smart Speed toggles

Playback log and recording:

- [ ] Copying the **Playback log** from Settings shows concise effect toggle lines, no episode URLs, and no per-buffer or per-silence-transition log spam
- [ ] Results (build number, episodes tested, audible impressions, and any follow-up tuning notes) are recorded under a `## Comments` heading in this file
- [ ] Any defect or tuning follow-up discovered is written up as a new ticket

## Comments

### 2026-12-21 · Closed without the check

Closed at the owner's request on 2026-12-21, without the checks that are still unticked. That says nothing about whether they would pass: no record of them on a phone exists. A fault found in normal use becomes a new ticket.
