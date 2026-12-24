# 04: Precise ad boundaries

**What to build:** Turn candidate ads into conservative, replayable skip intervals, preserving words immediately before and after each break.

**Blocked by:** 02 Native audio analysis

**Status:** ready-for-agent

- [ ] Recheck uncertain edges with shorter audio windows. Use local FFmpeg waveform and silence analysis to locate safe transitions and trim inward where needed. Preserve the original audio.
- [ ] Keep standalone paid reads and clear spots. Leave ambiguous endorsements, house mentions, legal disclosures, editorial clips and intertwined commentary audible. Reject any interval without defensible edges.
- [ ] Combine adjacent commercials only when no protected content lies between them. Return bounded source times for opening, mid-roll and closing breaks.
- [ ] Automate tests on known speech markers, continuous music, closely spaced ads, noisy transitions and imprecise model times. Verify retained speech by rendering the proposed skips against fixtures. No safe cut must yield an empty list.
