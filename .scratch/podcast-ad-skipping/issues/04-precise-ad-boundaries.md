# 04: Precise ad boundaries

**Owner decision, 2026-12-25.** Version `astra-6.3-v7` supersedes the original requirements and versions below. Apply the 0.90 first-pass threshold to each whole commercial. Skip a paid spot or standalone sponsor read in one continuous break, including its own disclaimers, fine print, required terms, safety and legal notices, intervening copy and closing call to action. Keep unrelated disclosures and editorial material audible. Group qualifying ads separated by at most two seconds unless the gap contains known editorial material. Preserve the original bytes and Undo Skip. See [skip selection](../../../scripts/adSkipping/README.md#skip-selection).

**Original scope:** Turn candidate ads into conservative, replayable skip intervals, preserving words immediately before and after each break.

**Blocked by:** 02 Native audio analysis

**Status:** done

- [x] Recheck uncertain edges with shorter audio windows. Use local FFmpeg waveform and silence analysis to locate safe transitions and trim inward where needed. Preserve the original audio.
- [x] Keep standalone paid reads and clear spots. Leave ambiguous endorsements, house mentions, legal disclosures, editorial clips and intertwined commentary audible. Reject any interval without defensible edges.
- [x] Combine adjacent commercials only when no protected content lies between them. Return bounded source times for opening, mid-roll and closing breaks.
- [x] Automate tests on known speech markers, continuous music, closely spaced ads, noisy transitions and imprecise model times. Verify retained speech by rendering the proposed skips against fixtures. No safe cut must yield an empty list.

## Comments

[analyzeEpisode](../../../scripts/adSkipping/analysis.ts) returns review candidates and separate `intervals` in source seconds. Publish only the intervals. Version `astra-6.3-v2` requires at least 0.90 confidence on both passes and at most two seconds of edge disagreement. Short clips cover the entire candidate. Only exactly touching confirmed spots can join.

Local checks use the FFmpeg-decoded waveform. Each interior edge requires one quiet pause of at least 120 ms near the agreed boundary, with 50 ms of quiet on each side of the cut. Unclear reads may remain audible. These are conservative pilot settings tested with synthetic audio, not measurements of real-show accuracy.

Run `npm test -- scripts/adSkipping` with FFmpeg, libmp3lame and Flite for all fixtures. The tests replay model responses, render skips with FFmpeg and compare retained words and markers against the source samples. No live model call or real recording is needed.

Version `astra-6.3-v3` also joins confirmed neighboring spots across gaps of at most 250 ms when the gap and a 10 ms margin on each side lie in one quiet run (at least 120 ms below −46 dBFS). Activity must bound that run on both sides. Protected material vetoes the join. The outer edges still require the same inward checks.

Version `astra-6.3-v4` accepts a unique focused match when a neighbor touches only the coarse estimate. If a local cut fails, an isolated pause can preserve a smaller skip at least two seconds inside both estimates, up to four seconds or 20% of the confirmed span per edge, whichever is smaller. Ambiguous pauses and protected material still veto the skip.

Version `astra-6.3-v5` removed focused rechecks and waveform requirements. A conflicting label, lower score or partial observation cannot cancel a qualifying detection. Only overlapping or touching skips join.

Version `astra-6.3-v6` supersedes the original blanket exclusion of legal disclosures. The processing tests check the actual request for both full and short clips. A synthetic read crosses both edges of an overlap during its terms. Rendering the scripted result retains an unrelated legal disclosure and a low-confidence read sample for sample. This tests processing with recorded responses, without measuring model accuracy.
