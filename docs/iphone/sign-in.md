# Staying signed in (ticket 15, 2026-11-29)

**On build 8.1, the sign-in moved to the keychain once, and lasted through a force-quit. Nothing else here has been tried on a phone** (ticket 15's last comment). The move from web storage has since been removed (ticket 14 of `.scratch/tincan-iphone-only/`, 2026-12-06): the sign-in reads only the keychain. "Source" means read in the installed package. "Read" means read on Apple's or AWS's pages by ticket 15. "Research" means it was found before the ticket, and not checked again. "Tested" means with Amplify's own code over a fake keychain and a fake Cognito, in `src/IphoneSession.test.tsx`.

Versions: `aws-amplify` 6.22.2, `@aws-amplify/auth` 6.21.2, `@aws-amplify/core` 6.19.3, `@aws-amplify/auth-construct` 1.12.0. **Check the Amplify parts again when they are updated.**

## How long a session can last
**The keychain doesn't make a session longer.**
- Read: by default, Cognito's refresh token [expires 30 days after sign-in](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html), and using the app doesn't extend that. Rotating the token doesn't either. It can be set from 60 minutes to 10 years.
- `amplify/` sets no length. The app client's template, made offline with the installed `auth-construct` from this repo's `defineAuth` settings, has no `RefreshTokenValidity`, `TokenValidityUnits` or `RefreshTokenRotation`. The user pool has no `DeviceConfiguration`, so there should be no device keys. `backend.ts` changes none of these.
- So 30 days is **expected**. **The deployed value hasn't been looked at**, and could have been changed by hand.
- Once Cognito refuses renewal, Amplify deletes its tokens. The phone retains the known listener’s local library and pending changes. They can keep listening offline across launches. The app offers sign-in when online and resumes sync only for that listener. Covered by the app tests for private libraries, pending a phone check.
- If Cognito rejects the access token during a password change, TinCan discards the cached credentials and saves the owner alone. Sync waits for a fresh sign-in even after relaunch. The same listener keeps their downloads and pending changes.
- A longer session needs a backend change, which the spec rules out, so it is the owner's decision.

## Amplify, and where it keeps tokens
- Source: **each `Amplify.configure` sets its storage back to `localStorage`**. `main.tsx` calls it once, through `configureAmplify`, and `iphoneServices()` then sets ours (`setKeyValueStorage`), before anything asks for a token. Never call `configure` after that.
- Source: **`loadTokens` takes any error for there being no session.** A first read that failed, with the next one working, showed the sign-in screen (tested). So `iphoneSession.ts` asks Amplify nothing until the keychain has been read, and then answers from memory.
- Source: Amplify deletes tokens only when Cognito clearly refuses them, not for a network or storage error. **An error from our storage must never be named like one of those** (`NotAuthorizedException` and others, matched by how they start).
- Source: `signOut()` doesn't wait for its tokens to be removed. It also ignores an error from Cognito, so **signing out offline removes them only from the phone**.
- Source: renewing keeps the refresh token, unless rotation is on. It's off, going by the template. **If it is ever turned on**, a new refresh token that isn't saved can sign the owner out, and a renewal from before signing out can no longer be told by its refresh token (see below). Look at both again.

## What is kept
- One generic-password item, with the service `com.brandontramos.tincan.sign-in` and the account `tokens`. **Changing either signs the owner out.** It gives no access group, so it is in the app's own, which needs no entitlement or new profile. It isn't sent to iCloud.
- It is `AfterFirstUnlockThisDeviceOnly`: read and written, locked or not, once the phone has been unlocked since it was turned on. It isn't moved to a new phone, so the owner signs in there. Read: Apple's default is `WhenUnlocked`, which would stop a renewal being saved just after the phone locks.
- Its text is JSON: `{"version":1,"tokens":{…}}`, with every key that Amplify uses. The optional `owner` field holds the Cognito subject for the offline library. During handover, `clearing` names the outgoing subject whose local records still need clearing. Only the keychain counts, **even with no tokens, as after signing out**. Build 8.1 marked the copy it made from web storage `copied: true`. That is now read like any other item, and is gone at the next write. A build that doesn't know the version leaves it alone.
- One write replaces everything. It updates the item, or adds it, and never deletes it first. Amplify stores its tokens one after another without waiting, so they are saved together (tested).

## Missing and failed stay different
| The keychain | The app |
| --- | --- |
| Holds an item | Asks Amplify |
| Says that there is none | Asks Amplify, which finds no session |
| Can't be read, doesn't answer in 3 s, or gives an answer or item that isn't understood | `unconfirmed`: the shell opens without access to account records until the keychain can identify the listener. The keychain is left alone |

- Swift throws for any status but "found" and "not found". It also doesn't believe "not found" while iOS says that protected data isn't available. That is only to be safe: nothing found shows that the keychain gives that answer wrongly.
- The answer says `found: false` outright, so that an empty one can't be taken for it.
- It is read again after 1 s, then after twice as long each time, up to a minute, and on return to the app. Once it can be read, whatever was waiting for the network tries again too (`withWaiting`).
- **An item that is never understood stays as it is.** The way out is to sign out, which replaces it, and sign in again. The old session then can't be ended at Cognito.

## History: moving the tokens from web storage (no longer in the code)
Builds before 8.1 kept the tokens in web storage. Build 8.1 moved them once on the owner's phone, and the code below was then removed. A build from before 8.1 can't see the keychain, so going back to one means signing in there, and **web storage's tokens are now never read**. This is how it worked. At each launch, before anything read a token:
1. If the keychain had an item that wasn't `copied`, it won, whatever web storage had. Web storage's tokens were removed.
2. If it had none, web storage's tokens were used, and copied with `copied: true`. The copy was read back and compared, **and only then were the old ones removed**.
3. If it had one that was `copied`, and everything left in web storage was also in it, the copy was used, and the rest was removed. If web storage had something different, it was copied again.

A failed copy left web storage as it was. The app went on from memory, and tried again at the next change, return or launch. Each step was tested with the app ending there.

## Signing out
1. The keychain is given an item with no tokens and a cleanup marker for the outgoing account, in one write, then read back. **This comes before telling Cognito, which can be slow.** If the app ends after this, it is signed out.
2. The app hides the library and stops playback. Amplify tells Cognito using the tokens still in memory. Then they go too.
3. Before another login, `prepareAccount` in `src/iphoneAssembly.ts` waits for native playback and the queue to clear, forgets the outgoing journal entries, removes the account’s device records and clears the playback log. The cleanup marker survives interruption. A failure blocks access and offers Retry.

- If step 1 can't be confirmed, the app says so, stays signed in, and deletes nothing else. Nothing more is saved until the next sign-in, as that could put back what was removed. **If the app ended before step 1's write, it is as if it hadn't been asked.**
- If the keychain can't be written to, but says that it has nothing, that is enough.
- After that, Amplify can't store anything until the next sign-in. A renewal that began before signing out, and ends after signing in again, is undone by its refresh token (tested). **Known and left:** if Cognito instead *refuses* such a late renewal, Amplify would delete the new tokens.
- **Research: keychain items usually outlast deleting the app, but Apple doesn't promise it.** So to remove access, **sign out before deleting the app**. Never clear the keychain on a "first launch": cleared storage looks the same.

## Account changes and integration points

- The authenticated Cognito subject selects a local library. `accountStorage` in `src/deviceAccount.ts` scopes the library copy, pending podcast edits, last episode, restored screen, theme and player settings except skip intervals. Forward and back intervals stay on the device across sign-outs and account changes. The first existing library choice is carried over if the device has no saved intervals. A mounted library can renew, but it cannot follow a replacement login. Each listening retry checks that the original session is still current.
- Switching after expiry writes the incoming subject and outgoing cleanup marker together. The new library waits until cleanup succeeds. Losing connectivity or renewing the same login alone does not clear the library.
- **Downloads (05) and shelf (06).** Await account-specific removal in `prepareAccount` before `session.cleaned()`. Repeat safely on restart. Bind incoming resources before returning, and keep them inaccessible while identity is unknown. Existing shelf disconnect on definitive session loss and listener-specific book journals remain in effect. See [download isolation and upgrade notes](downloads.md#what-is-kept-on-the-phone) for the private download store and legacy transfers.
- **Verified adoption (08).** Follow [the migration procedure](../library-migration.md). The authenticated API must return the completed original listener receipt matching the confirmed subject. Before opening that library, the app adopts the unprefixed device records, standalone player settings and ownerless native episode journal. It merges pending edits by device time, keeps private preferences and binds legacy downloads and shelf access. The completion marker survives sign-out. Unverified log history is cleared on first preparation. After an offline upgrade the app checks again on reconnect or foreground return, even with valid tokens. It leaves unassigned records private until verification succeeds. If the listener changes while verification is pending, the previous receipt cannot open or modify the new library.

## Prepared streams while locked

- After a successful eligibility check, the page gives native audio its access token and regional AppSync endpoint. The refresh token stays off the audio bridge. When a grant needs fresh access, `PreparedSession` reads the existing sign-in item on the same serial queue as sign-out. It checks the owner, client, issuer and original access token or matching Cognito [revocation identifier](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html) (`origin_jti`). It can reuse a newer access token from Amplify for that login.
- Overlapping requests share one Cognito [`REFRESH_TOKEN_AUTH` request](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html). The endpoint is the regional Cognito service. The native player checks the saved login again after the response, keeps renewed access in memory, and never writes the sign-in item. Only AppSync issues a new media grant. Changing accounts or withdrawing eligibility invalidates outstanding requests.
- The repository configures a public app client without refresh token rotation. If the client changes to rotation, the native flow will fail closed. Revisit playback before changing the authentication flows, Amplify storage keys, user pool or AppSync endpoint. The locked tests use synthetic credentials and HTTP responses. Live Cognito and physical background execution require device verification.

## Audiobookshelf access

The listener’s refresh credential lives in a separate Keychain service. Each TinCan subject has its own Keychain account and cache root. Swift keeps the catalog and covers under a random directory ID in that root. A successful reconnect reuses it only if the normalized HTTPS origin, authenticated listener ID and chosen library ID all match. Missing identity gets a fresh cache. A refresh denied during playback or a cover request marks the shelf expired, including across relaunch, and offers Reconnect.

- `prepareAccount` binds the shared shelf actor before opening the library. A missing subject makes the shelf unavailable. A change of subject cancels sign-in, renewal, catalog and audio requests. Cleanup clears the previous subject’s credential and cache before acknowledging the handover marker, even after a restart.
- Disconnecting Audiobookshelf stops the book, cancels reads and clears that item and its cache. Podcast playback and saved book places survive.
- Explicit TinCan sign-out disconnects the shelf before ending the TinCan session. A definitive session loss on startup or after reconnect also clears book access before the sign-in form becomes available. A failed cleanup offers Retry. Unconfirmed sessions, including an unreadable Keychain, leave stored access alone.
- Session expiry preserves unsent listening changes for reauthentication. Signing back in to the same TinCan account lets that listener recover their book changes. Signing out explicitly or signing in to a different account after expiry removes the outgoing listener’s book and episode changes before opening another library.

### Upgrade and book places

- Only verified adoption may read the original Audiobookshelf Keychain item and move its cached shelf. Swift binds the connection to the TinCan subject, verifies the scoped credential before clearing the old one and leaves an existing private connection or disconnect in charge. The Audiobookshelf server’s own listener ID cannot establish that subject.
- The recording ID remains the native SHA-256 hash. Use `bookStateId(subject, recordingId)` in `amplify/functions/save-book-state/saveBookState.ts` for a new cloud row with `listenerId` and `bookId`. Preserve device time and any newer owned place. The app uses the same signed subject for book journal replay and every page of a read. User-pool clients can only read their own model rows. The authenticated `saveBookState` mutation handles writes.

## Keeping tokens private
- **Only `iphoneSession.ts` may use `bridge.tokens`.** `assembleIphoneServices` (`src/iphoneAssembly.ts`) takes it out of the bridge before passing the rest on. That is kept by the types, not at run time: any script in the page could call the plugin. The page runs only the app's own code.
- Source: in a debug build, Capacitor logs the start of each answer, and calls in full. Release builds, which are all that reach the phone, don't. `loggingBehavior` in `capacitor.config.json` is now `none`, so that no build does. **Leave it so.**
- The lines of `iphoneSession.ts` in the playback log are a fixed list, which the types enforce. Swift gives only a status number. Every test checks that no token or username is in the log.
- The tests make their tokens as they run, and they can't be taken for real ones. Keep it that way.

## In the log
Every `sign-in` line means that something went wrong: `not saved`, `not read`, `not understood` and `not removed`, each once for each page. Build 8.1 also wrote `sign-in moved to the keychain` and `not moved`; no build does now. `sign-in read from the keychain after all` means that it then worked. `native keychain not read` and `native keychain not written` give iOS's own `status` number, only for the first failure in a row. For example, `-25308` is `errSecInteractionNotAllowed`, and `-34018` is `errSecMissingEntitlement`.

## First sign-in with temporary access

The [invitation procedure](onboarding.md#once-all-checks-pass) requires a compatible build. An ordinary sign-in can return Amplify’s [new password step](https://docs.amplify.aws/react/frontend/auth/sign-in/). Only a successful `confirmSignIn` and the authenticated subject from `getCurrentUser` let setup enter the same session save and account preparation as a regular login.

Two details to recheck on Amplify upgrades (tested with the versions above in the rendered session tests):

- The active challenge is shared even across Amplify contexts. TinCan runs only one sign-in or confirmation at a time. Cancelling closes the form immediately. While the previous call is finishing, the next listener must wait and submit again. No password is queued. TinCan removes the `CognitoSignInState.*` copy after each step when session storage is accessible. Blocked storage cannot override the result or interrupt account handover.
- Amplify writes tokens before returning the result. Setup uses an isolated, in-memory token provider through `createAmplifyContext`. The iPhone session adopts that set only for the current attempt while the form is still open. Cancellation cannot prevent Cognito from changing the password if the request already reached it. In that case, try signing in with the new password.
