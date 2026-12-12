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

## Comments

### Automated verification, 2026-12-12

The merge of [#173](https://github.com/BrandonTRamos/Podcasts/pull/173) into `main` produced `1d361c64d892126daf805a38168460dcb7a66d8b`. Its Git tree `d213ec1ad859fab9c7ff1d4b536e02feba7e34e3` matches both the reviewed head `00f30a43afe2755f48fd1a8c5c9a47bd40d47e6c` and the sandbox retest revision `6d5c701616233e33444d5d514e230551e7ff7f36`.

**Passed**

- The [integration CI run](https://github.com/BrandonTRamos/Podcasts/actions/runs/49035164576) passed lint, client and backend type checks, all 1,027 Vitest tests across 71 files and the build. The [iPhone checks](https://github.com/BrandonTRamos/Podcasts/actions/runs/49035164569) passed the web build, Capacitor sync, all 400 Swift tests on macOS and unsigned iPhone compilation.
- [Ticket 06](06-sync-audiobook-listening-state.md#live-disposable-amplify-sandbox) recorded authenticated access, HTTP 401 for anonymous list and create, first saves, retries and conditional writes using synthetic records. The integration team's second disposable sandbox run at `6d5c701` confirmed authenticated access through the real client, anonymous denial, convergence of concurrent creates, equal-time acceptance, stale-save rejection, newer rewinds, episode defaults and isolation between books and episodes. Both runs verified cleanup.
- [CI on the main push](https://github.com/BrandonTRamos/Podcasts/actions/runs/49035943144) passed the lockfile check, lint, client and backend type checks, 1,027 tests in 71 files and the build.
- TinCan Amplify job 113 on `main` in `us-east-1` succeeded at the merge SHA. BUILD, DEPLOY and VERIFY all succeeded. The live `deployed-commit.txt` named that exact SHA. Its SHA-256 matched the published configuration, which included the `BookState` model.
- The [iPhone release on the main push](https://github.com/BrandonTRamos/Podcasts/actions/runs/49035943180) verified production configuration, built and synced the client, signed build **45.1** (run 45, attempt 1) and uploaded it to TestFlight. The upload log reported success.

**Failed.** No failures in these automated checks or deployment runs.

### Initial handoff before owner testing

**Unrun.** TestFlight availability, installation, Automatic Updates setting and iOS version remain unconfirmed. No owner observations or approved deferrals recorded.

All physical checks above remain open, including listener login and relaunch, Library and themes, cellular streaming and chapter timing, locked playback and diagnostics, interruptions and session renewal, resume and sync recovery, format and Replay checks, Audiobookshelf history, podcast switching and queue isolation, disconnect and sign-out. Use isolated data for clean-client recovery and preserve the live installation and unsynced changes.

### Owner observations, 2026-12-12 — TestFlight 45.1

**Confirmed.** The owner confirmed Automatic Updates were off and updated to **45.1** (`1d361c64d892126daf805a38168460dcb7a66d8b`) on iOS **27.2.1**. TinCan opened on a podcast in Library. The owner confirmed the segment order of Podcasts, Audiobooks, In Progress. Whether that podcast matched the previous view and whether a fresh launch opens Latest remain unconfirmed.

**Failed.** The first tap on Audiobooks, before connecting Audiobookshelf, removed the entire app interface including navigation. Only the dark grain background and iOS status bar remained.

**Pending.** Retest the first tap on a build containing the fix. Listener login and all subsequent physical checks above remain open. No owner-approved deferrals.

### Local diagnosis and regression, 2026-12-12

**Reproduced.** An optimized Linux Swift probe used the app's shelf types and Capacitor 8.6.3's encoder and result serializer, with Linux adaptations for Combine and dates. The encoder drops empty arrays. An unconnected `BookShelf()` produced `{}`, and an empty connected shelf retained only its library name. The existing fake supplied `books: []` for empty shelves.

A production-mode Vite build of the app in headless WebKit replayed these synthetic replies through Capacitor's iOS JavaScript bridge and the real Books adapter. From a restored podcast or from Latest, the first tap called `find` on the missing `books` field. React cleared the root and all five navigation buttons disappeared. Adding only `books: []` restored the connection prompt. A populated shelf also worked before the fix.

**Fixed locally.** The Books adapter now restores the empty array for current, connect, refresh and disconnect. `npm test -- src/native/capacitorBooks.test.tsx` failed at `Audiobooks.tsx:117` before the fix and passed afterward, including an empty connection, failed refresh and disconnect. The WebKit replay kept all five navigation buttons and showed the correct prompt, empty state, populated shelf, storage error or unreachable message. These results do not establish a pass on the iPhone.

**Passed locally.** On Node 24, `npm ci` left the lockfile unchanged. `npm run check` passed lint, both type checks and all 1,028 tests in 72 files. The focused adapter, Audiobooks, Background, BookState and Library suites passed all 69 tests. `npm run sync:iphone` built and synced the client with no tracked iOS changes. The macOS Swift suite and unsigned iPhone compilation for the fix were not run locally.
