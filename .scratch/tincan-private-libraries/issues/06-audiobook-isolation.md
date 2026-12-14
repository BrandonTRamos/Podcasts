# 06: Audiobook isolation

**What to build:** Keep each listener's Audiobookshelf connection, cached shelf and book positions private, even for the same recording on a shared iPhone.

**Blocked by:** 04: Account switching

**Status:** done

**Spec stories:** 19, 20, 22, 23, 24, 25

- [x] A different TinCan account cannot inherit a connection, credentials, catalog, artwork, stream or playback controls. Sign-out disconnects the shelf. Delayed renewals and playback callbacks cannot restore the previous session.
- [x] Scope book state by authenticated account and recording. Two listeners can independently create and change positions and finished flags for the same recording. A known recording ID grants no access to another listener's state.
- [x] Apply ADR 1 per listener and recording. Replay pending changes only under their original account. Reconnecting the same library restores that listener's synced position without affecting podcast state.
- [x] Use the audiobook, book state and native playback tests to switch accounts on one device, replay a late save and reconnect. Verify both listeners' positions and shelf access with synthetic data. Keep Audiobookshelf permissions unchanged.

## Comments

Agreed public test boundaries before implementation (spec Testing Decisions 1 and 3):

- Use the book state API and authenticated handler with synthetic identities to check independent saves, conflict winners and paginated recovery. These tests cannot establish deployed AppSync authorization.
- Drive the full app with one persistent fake iPhone to check account changes, pending playback, sign-out and reconnection. Exercise the native shelf and playback interfaces with fixture HTTP for credential, cover, stream and late callback isolation. Hardware and real authorization checks remain in 08 and 09.

### Implementation and handoff

- The book state handler uses the authenticated Cognito subject from 01’s `listenerIdOf` (identical to `a5643aa`). The model allows owner reads only. The handler conditions updates on listener, recording and device time, and returns only a matching winner. The client checks the original subject and pins its token during saves and paginated reads.
- The shared native shelf now binds credentials and cache access to one TinCan account, cancels work on replacement and clears the outgoing account before acknowledging cleanup. Expiry retains that listener’s journal for reauthentication. Audiobookshelf server permissions and podcast state are unchanged.
- **08** should use `bookStateId` with the verified subject and original recording hash. See [upgrade and book places](../../../docs/iphone/sign-in.md#upgrade-and-book-places) for the legacy Keychain and cache locations. Unassigned records remain untouched. **08 and 09** should test two real authenticated sessions against the test backend, including direct model operations, live events, the custom mutation and a shared iPhone.
- Status applies to this integration run. Completion on main still requires the integration pull request to merge.

### Local verification

- Synthetic two-listener tests reproduced the shared shelf and replacement-token races before the fixes. Covered late renewal, stream invalidation, lock-screen input, an outstanding save, independent positions and finishes, equal-time rewind, reconnection and an unreadable Keychain.
- Node 24 clean install, lint, client and backend typechecks, iPhone client build and diff checks passed. Of 1,074 tests across 76 files, 1,071 passed in the five-worker run. Three unrelated runtime, alert and transcript tests timed out. All 82 tests in those three files passed with one worker at the original timeout.
- Local CDK synthesis passed. Checked synthesized owner filters and denial of direct user-pool mutations, and validated the handler’s GraphQL operations against the generated schema. No deployment or live authorization checks.
- All changed Swift files parsed. A Linux Swift 6.2 harness passed 22 shelf and stream tests using FoundationNetworking, Swift Crypto and Linux delegate syntax. The Apple engine routing test, Xcode compilation, Apple-platform playback tests and physical-device checks remain unverified. No production or Apple changes or invitations.
