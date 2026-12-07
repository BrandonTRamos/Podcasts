# 14: The sign-in's move from web storage goes

**What to build:** The iPhone app's sign-in holds only what it does now. It reads the keychain and nothing else: the one-off move of tokens from web storage, which build 8.1 made on the owner's phone, is removed with its tests. The owner stays signed in through the update, and everything else about signing in, renewing and signing out behaves as before. This ticket stands alone, so it can be left out or reverted without touching the rest. (Spec: "The move of the sign-in from web storage goes, by itself" and "The sign-in" under Testing Decisions; stories 1, 25, 26.)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Read first:** `docs/iphone/README.md` and `docs/iphone/sign-in.md`, all of it; `src/iphoneSession.ts`; `src/IphoneSession.test.tsx`; `src/test/fakeNativeTokens.ts`; the spec's two sections named above.

`docs/iphone/sign-in.md` says that build 8.1 moved the sign-in to the keychain once on the owner's phone. That is what makes this safe. If the notes or the tickets they cite say otherwise on a closer reading, stop and say so.

- [ ] The sign-in never reads tokens from web storage, and nothing copies them to the keychain
- [ ] A keychain item marked as a copy is read like any other item, and the listener stays signed in. A new test covers this
- [ ] Signing out removes the tokens from the keychain and ends the session at Cognito, as now, and is still reported as not done when the keychain can't confirm it
- [ ] Unchanged, with their tests passing as they are: the keychain read once for each page; the app opening when the keychain can't be read, and signing in as soon as it can; an item that isn't understood; renewals saved as a whole set; a renewal that can't be saved; signing out not undone by a late renewal or a slow read; signing in again afterwards
- [ ] The eleven tests under "the tokens that earlier builds kept in web storage" are deleted
- [ ] A sign-out test is deleted only if it exists because web storage might hold tokens. Each one deleted is listed in the pull request with that reason. One that also guards something else is rewritten to guard only that
- [ ] The playback log's lines about moving the sign-in are gone. No line can hold a token or a key, as now
- [ ] `docs/iphone/sign-in.md` describes the sign-in as it now is. What it says was learned about the move is kept as history, marked as no longer in the code
- [ ] The pull request says what the owner should see: still signed in after the build installs. If not, signing in once puts it right, and that is a finding to report
- [ ] `npm run check` is green
