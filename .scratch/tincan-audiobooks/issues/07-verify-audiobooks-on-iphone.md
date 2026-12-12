# 07: Verify audiobooks on the iPhone

**What to build:** Verify the complete experience on a TestFlight build containing the preceding tickets. Run automated checks first, then guide the owner through physical iPhone checks one step at a time. Record what the owner observed separately from automated results.

**Blocked by:** 05: Navigate audiobook chapters, 06: Sync audiobook listening state through AWS

**Status:** ready-for-agent

**Spec stories:** 1–34. This ticket verifies the integrated behavior and requires the owner's iPhone for the physical checks.

- [ ] Identify the tested revision, TestFlight build and iOS version. Record client, backend, build and Swift regression results, plus the disposable sandbox results from ticket 06. Resolve integration failures before asking the owner to test.
- [ ] Connect through the ordinary listener login and reopen the app. Confirm the three Library segments, restored screen, fresh-launch Latest default, shelf, covers and readable controls in both themes. The earlier temporary API key test does not establish production login success.
- [ ] On cellular, stream the single-file edition of Speaker for the Dead from Thor before a full download. Verify direct partial reads, all 20 chapter markers including the short opening, a jump to hour 14 and a seek back. Confirm chapter and whole-book times agree.
- [ ] Listen while locked across a 60-second checkpoint. Exercise lock-screen controls, interruption recovery, network switching and session renewal while locked. Check sanitized diagnostics and confirm no credentials or private stream addresses appear.
- [ ] Pause, terminate and reopen. Resume within two seconds of the last saved place. Verify sync after reconnection and recovery from a clean test client using isolated data. Do not delete the owner's live installation or unsynced state to simulate a reinstall.
- [ ] Use short authorized recordings to verify AAC M4A, MP3, chapterless seeking, natural completion and Replay. Check unsupported media and retry behavior. Confirm Audiobookshelf listening history remains unchanged by TinCan.
- [ ] Switch episode → book → episode with a nonempty queue. Verify both places, independent speeds, podcast effects and queue order. Confirm book completion, failure and remote Next never start a podcast. Check disconnect and sign-out remove book access.
- [ ] Record passed, failed and unrun checks separately with evidence and any owner-approved deferrals. Keep private recordings, artwork, account details and credentials out of the tracker. Report any remaining device checks explicitly.
