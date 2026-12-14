# Staying signed in (ticket 15, 2026-11-29)

**On build 8.1, the sign-in moved to the keychain once, and lasted through a force-quit. Nothing else here has been tried on a phone** (ticket 15's last comment). The move from web storage has since been removed (ticket 14 of `.scratch/tincan-iphone-only/`, 2026-12-06): the sign-in reads only the keychain. "Source" means read in the installed package. "Read" means read on Apple's or AWS's pages by ticket 15. "Research" means it was found before the ticket, and not checked again. "Tested" means with Amplify's own code over a fake keychain and a fake Cognito, in `src/IphoneSession.test.tsx`.

Versions: `aws-amplify` 6.22.2, `@aws-amplify/auth` 6.21.2, `@aws-amplify/core` 6.19.3, `@aws-amplify/auth-construct` 1.12.0. **Check the Amplify parts again when they are updated.**

## Private libraries and first sign-in

See the [server contract](../library-server.md) and [cutover and recovery runbook](../library-migration.md) before preparing any upgrade.

An invited listener uses their own email and temporary password. `CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED` opens a fresh password field. A rejected password can be retried; an expired challenge starts again. Neither challenge grants library access. There is no account list or public registration. Settings identifies the active account and offers the same sign-out as Library.

- The immutable library key is Cognito `sub`, never email or sign-in order. Build a new service for each opening, with that subject and a generation check. Observations, replies, OPML workers and writes from closed generations must stop. The adapter must also check the token subject at each request, including retries. The phone's checks are not server authorization.
- Only an authenticated online `legacyOwner` answer can start an upgrade. The server privately verifies the original subject; the phone gets a Boolean, not someone else's identifier. Guests start with empty, independent podcast libraries. No guest can connect Audiobookshelf, even with their own credentials, or get book screens, cache, playback, logs or book sync.
- `libraryStorage.ts` scopes the complete episode lists, other list snapshots, unsent changes, last episode, view and playback log under `library:<encoded sub>:` in device storage. `originalListener` reserves the legacy source. Copy, compare and remove each source individually. If quota prevents duplicating a value, keep its original slot and map it to this listener alone after verifying `originalCopied`. Reserve space for both completion markers before copying anything. A log that cannot fit twice stays in the original slot for that listener only. Never reimport an acknowledged change. Keep theme and playback preferences device-wide.
- In Application Support, `LibraryFiles.swift` copies the unlabelled journal, log and run history byte for byte into `Listeners/<SHA256(sub)>/`, compares the copies and only then commits the original mapping in `libraries.json`. Keep the originals quarantined. The original download partition stays in place for iOS transfers already running. Other listeners never use that partition. The mapping is permanent, not a last-user preference.
- Each store can retry independently after interruption. Neither is opened to the UI until both succeed. An I/O error, conflict or missing first proof gives Retry. Do not delete the app, clear storage, change ownership or ask for logout to upgrade. Restore connectivity, unlock or free space as appropriate. Investigate persistent conflicts with access still closed.
- With renewal unavailable, only a known matching subject can reopen an already prepared library. Require the keychain association and matching token subjects; a decoded token is not proof for a new claim. Native code queries the bundled AppSync endpoint with the stored access token, checks the authenticated subject, and binds the result to one opening. Before opening, finish any pending renewal on the serial token queue. The protected digest binds the entitlement to the per-sign-in refresh secret so bearer renewal does not prevent offline access. A different sign-in requires new proof. An authoritative denial revokes offline access. Original offline access also requires the native original mapping. Unconfirmed sessions cannot issue data requests. An unknown listener gets no library, not even a previous listener's artwork or queue.

## How long a session can last
**The keychain doesn't make a session longer.**
- Read: by default, Cognito's refresh token [expires 30 days after sign-in](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html), and using the app doesn't extend that. Rotating the token doesn't either. It can be set from 60 minutes to 10 years.
- `amplify/` sets no length. The app client's template, made offline with the installed `auth-construct` from this repo's `defineAuth` settings, has no `RefreshTokenValidity`, `TokenValidityUnits` or `RefreshTokenRotation`. The user pool has no `DeviceConfiguration`, so there should be no device keys. `backend.ts` changes none of these.
- So 30 days is **expected**. **The deployed value hasn't been looked at**, and could have been changed by hand.
- Once Cognito refuses to renew a session, Amplify deletes its tokens, and the next launch asks to sign in. **That is so offline too, where nobody can sign in, so downloads can't be reached.** If renewal is merely unavailable, only the prepared, identity-bound library above can open offline.
- A longer session needs a backend change, which the spec rules out, so it is the owner's decision.

## Amplify, and where it keeps tokens
- Source: **each `Amplify.configure` sets its storage back to `localStorage`**. `main.tsx` calls it once, through `configureAmplify`, and `iphoneServices()` then sets ours (`setKeyValueStorage`), before anything asks for a token. Never call `configure` after that.
- Source: **`loadTokens` takes any error for there being no session.** A first read that failed, with the next one working, showed the sign-in screen (tested). So `iphoneSession.ts` asks Amplify nothing until the keychain has been read, and then answers from memory.
- Source: Amplify deletes tokens only when Cognito clearly refuses them, not for a network or storage error. **An error from our storage must never be named like one of those** (`NotAuthorizedException` and others, matched by how they start).
- Source: Amplify’s `signOut()` doesn't wait for its tokens to be removed. It also ignores an error from Cognito, so **signing out offline removes them only from the phone**.
- Source: renewing keeps the refresh token, unless rotation is on. It's off, going by the template. **If it is ever turned on**, a new refresh token that isn't saved can sign the owner out, and a renewal from before signing out can no longer be told by its refresh token (see below). Look at both again.

## What is kept
- One generic-password item, with the service `com.brandontramos.tincan.sign-in` and the account `tokens`. **Changing either signs the owner out.** It gives no access group, so it is in the app's own, which needs no entitlement or new profile. It isn't sent to iCloud.
- It is `AfterFirstUnlockThisDeviceOnly`: read and written, locked or not, once the phone has been unlocked since it was turned on. It isn't moved to a new phone, so the owner signs in there. Read: Apple's default is `WhenUnlocked`, which would stop a renewal being saved just after the phone locks.
- Its text is JSON: `{"version":1,"tokens":{…}}`, with every key that Amplify uses. Optional `owner` and `email` fields hold the previously authenticated subject and its display login. At launch only the keychain counts, **even with no tokens, as after signing out**. If a subsequent write fails, Swift authenticates the current in-memory bearer with AppSync instead of using a missing or expired stored bearer. Offline access still requires the same saved sign-in and protected grant. Build 8.1 marked the copy it made from web storage `copied: true`. That is now read like any other item, and is gone at the next write. A build that doesn't know the version leaves it alone.
- One write replaces everything. It updates the item, or adds it, and never deletes it first. Amplify stores its tokens one after another without waiting, so they are saved together (tested).

## Missing and failed stay different
| The keychain | The app |
| --- | --- |
| Holds an item | Asks Amplify |
| Says that there is none | Asks Amplify, which finds no session |
| Can't be read, doesn't answer in 3 s, or gives an answer or item that isn't understood | `unconfirmed`: a neutral screen offers Retry. No library is opened or replayed. |

- Swift throws for any status but "found" and "not found". It also doesn't believe "not found" while iOS says that protected data isn't available. That is only to be safe: nothing found shows that the keychain gives that answer wrongly.
- The answer says `found: false` outright, so that an empty one can't be taken for it.
- It is read again after 1 s, then after twice as long each time, up to a minute, and on return to the app. Once it can be read, whatever was waiting for the network tries again too (`withWaiting`).
- **An item that is never understood stays as it is.** Retry only after a compatible build can read it. Never let a new login overwrite an unknown session.

## History: moving the tokens from web storage (no longer in the code)
Builds before 8.1 kept the tokens in web storage. Build 8.1 moved them once on the owner's phone, and the code below was then removed. A build from before 8.1 can't see the keychain, so going back to one means signing in there, and **web storage's tokens are now never read**. This is how it worked. At each launch, before anything read a token:
1. If the keychain had an item that wasn't `copied`, it won, whatever web storage had. Web storage's tokens were removed.
2. If it had none, web storage's tokens were used, and copied with `copied: true`. The copy was read back and compared, **and only then were the old ones removed**.
3. If it had one that was `copied`, and everything left in web storage was also in it, the copy was used, and the rest was removed. If web storage had something different, it was copied again.

A failed copy left web storage as it was. The app went on from memory, and tried again at the next change, return or launch. Each step was tested with the app ending there.

## Signing out
1. Close the generation and hide the library. Swift persists the departing subject before cleanup, invalidates bridge access and stops native playback and the queue.
2. Write an empty token set and read it back before telling Cognito from memory. Offline logout revokes local access, not necessarily the remote session.
3. Forget only this subject's local library records and pending journal changes. Keep scoped downloads, log and readiness marker. Disconnect the shelf, clear web caches and cookies, then clear the pending flag. An interrupted logout resumes before any library can open; an error blocks switching and offers Retry.
4. Reload the production page before showing another login so an old Amplify renewal cannot clear or replace another listener's tokens. Session expiry is not explicit logout: keep pending changes for the same subject.

- **Research: keychain items usually outlast deleting the app, but Apple doesn't promise it.** So to remove access, **sign out before deleting the app**. Never clear the keychain on a "first launch": cleared storage looks the same.

## Audiobookshelf access

Only the verified original listener has Audiobookshelf access. Their refresh credential lives in a separate Keychain service. Swift caches the catalog and covers under a random directory ID in that item. A successful reconnect reuses it only if the normalized HTTPS origin, authenticated listener ID and chosen library ID all match. Missing identity gets a fresh cache. A refresh denied during playback or a cover request marks the shelf expired, including across relaunch, and offers Reconnect.

- Disconnecting Audiobookshelf stops the book, cancels reads and clears that item and its cache. Podcast playback and saved book places survive.
- Explicit TinCan sign-out disconnects the shelf before another login. A definitive session loss on startup or after reconnect also clears book access before the sign-in form becomes available. A failed cleanup offers Retry. Unconfirmed sessions, including an unreadable Keychain, leave stored access alone.
- Session expiry preserves unsent listening changes for reauthentication. Only the matching TinCan owner receives their book changes. Explicit TinCan sign-out retains its existing policy of forgetting listening changes.

## Keeping tokens private
- **Only `iphoneSession.ts` may use `bridge.tokens`.** `assembleIphoneServices` (`src/iphoneAssembly.ts`) passes a distinct `NativeLibrary` to content services. That is kept by the types, not at run time: any script in the page could call the plugin. The page runs only the app's own code.
- Source: in a debug build, Capacitor logs the start of each answer, and calls in full. Release builds, which are all that reach the phone, don't. `loggingBehavior` in `capacitor.config.json` is now `none`, so that no build does. **Leave it so.**
- The lines of `iphoneSession.ts` in the playback log are a fixed list, which the types enforce. Swift gives only a status number. Every test checks that no token or username is in the log.
- The tests make their tokens as they run, and they can't be taken for real ones. Keep it that way.

## In the log
Every `sign-in` line means that something went wrong: `not saved`, `not read`, `not understood` and `not removed`, each once for each page. Build 8.1 also wrote `sign-in moved to the keychain` and `not moved`; no build does now. `sign-in read from the keychain after all` means that it then worked. `native keychain not read` and `native keychain not written` give iOS's own `status` number, only for the first failure in a row. For example, `-25308` is `errSecInteractionNotAllowed`, and `-34018` is `errSecMissingEntitlement`.
