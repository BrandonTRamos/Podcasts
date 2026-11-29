# 15: Stay signed in on the iPhone

**What to build:** On the iPhone app, signing in once is enough. The sign-in tokens are kept in native storage that iOS does not clear, so losing web storage never signs the owner out. (Spec: Sign-in and local data; stories 11 to 13, 66.)

**Blocked by:** 05, 13

**Status:** done

**Phone checks:** ended by the owner on 2026-11-29. Some of what is ticked was accepted without being tried: see the last comment.

**Read first:** `docs/iphone/builds-and-signing.md`, "Signing without a Mac": the app's own keychain access needs no new entitlement, but a sharing group would, and may need a new provisioning profile from the owner. And `docs/iphone/capacitor-and-swift.md`, on npm plugins: there are none so far, and it says what one would mean for the signing job. For the human step, `docs/iphone/phone-checks.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [x] On the iPhone app, sign-in tokens are kept in native storage, the keychain for preference, reached through the native bridge
- [x] The owner is still signed in after a relaunch, after an update from TestFlight, and after web storage has been emptied
- [x] Signing out removes the tokens from the phone
- [x] With no network and an expired session, the app still opens to the library and plays stored episodes, as now
- [x] The web app's sign-in is unchanged
- [x] Which storage was used, and why if not the keychain, is recorded under `## Comments`
- [x] Tests drive the whole app over the fake native bridge: signed in after a relaunch with web storage emptied; signed out after signing out
- [x] On the phone: signed in after a force-quit and after installing a newer build. Result recorded under `## Comments`

## Comments

### 2026-11-29: built, waiting for the phone

Everything that can be done without the phone is done. **Nothing here has been tried on a phone.** How it works, what was checked in Amplify, and what each line in the log means are in `docs/iphone/sign-in.md`.

**The keychain was used**, through our own Swift. The tokens are in one item, in the app's own default keychain access. There is no npm package, entitlement, sharing group, new profile, workflow change or backend change.

#### For the owner to decide: how long a session lasts

**The keychain doesn't make a session longer.** AWS's page says that by default a session ends **30 days after sign-in**, however often the app is used. Nothing in `amplify/` changes that. The app client's template was made here from the same sign-in settings with the installed packages, and it sets no length and no rotation. So 30 days is what the code shows. **The deployed setting hasn't been looked at.**

- **Story 12** (signed in across launches, updates and weeks of not opening the app): this stops iOS clearing web storage from signing the owner out. But, going by the code, they will have to sign in about every 30 days. "Weeks of not opening" holds only until 30 days after they last signed in. So "signing in once is enough" isn't met beyond that.
- **Story 66** (offline playback with an expired session): **it holds only if Cognito hasn't yet refused the session.** If the app is opened online after the 30 days, Amplify deletes the tokens. Until the owner signs in again, the app opens on the sign-in screen, **offline too, where they can't sign in, so they can't reach their downloads**. A session that ran out but hasn't been refused still opens offline. Both were tried with Amplify's own code, in a test that wasn't kept. The web app uses the same code. This ticket doesn't change it, as the fourth criterion says "as now".
- **Ticket 16**, "Still signed in after a week": this can pass and **say nothing about the 30 days**. It is also only a good check if the owner's last sign-in was less than about 30 days before the end of that week. Note the date of it.

The choices, none of which is made here:
1. Leave it, and sign in about once a month, **and before a flight**.
2. A separate backend change to make the session longer, up to 10 years. The spec rules out backend changes, so it would need the owner's agreement. The web app uses the same app client, so its sessions would be longer too, and a stolen token would work for longer. It should be assumed that the owner would have to sign in once more for it to apply. Check the template and the deployed setting first.
3. A separate change so that a refused session still opens the app offline. That needs its own ticket, and isn't needed for this one.

**Not ticked**: everything that depends on the phone's real keychain, or what iOS does. The app's half of each is tested, with Amplify's own code over a fake keychain and a fake Cognito (`src/IphoneSession.test.tsx`). `TokenItem.swift` has unit tests, with the keychain's answers faked. Its real calls, and `TokensPlugin.swift`, are only compiled.

**Decided, and why**

- **A keychain that can't be read isn't being signed out.** Amplify takes any error in reading a token for there being no session. A failed first read followed by one that worked showed the sign-in screen, in a test. So Amplify is asked nothing until the keychain has been read. Until then, the app opens on its saved library, and nothing is written or deleted. It tries again by itself. **An item that can't be understood stays as it is.** Signing out replaces it.
- **Web storage's tokens go only once the copy has been read back and is the same.** Until then, the copy is marked, so a bad or half-finished one is never trusted over web storage. Once anything else has been stored, only the keychain counts. So older tokens never replace newer ones.
- **The tokens are saved together.** Amplify stores them one after another, so the keychain never has some of one set and some of another.
- **If a renewal can't be saved, the owner stays signed in.** It is tried again later. The refresh token isn't changed by renewing, unless rotation is on.
- **Signing out empties the keychain first**, in one write, before telling Cognito, which can be slow. It leaves an item with no tokens, so that no launch takes up old ones from web storage. **If that can't be confirmed, the app says so and stays signed in.** Nothing more is saved until the next sign-in. Before this, it would have shown the sign-in screen with the tokens still there.
- **A renewal that ends after signing out stores nothing**, even after signing in again.
- **Capacitor's logging is off in every build.** In a debug build, it prints bridge calls and the start of each answer. Release builds, the only ones on the phone, already didn't.
- **A new phone means signing in again**, as the item is for this phone alone.

**Known and left**

- If Cognito refuses a renewal that began before signing out, and the answer comes after signing in again, Amplify deletes the new tokens. That is a very short time, and the web app has it too.
- If the app ends before the keychain is first written to, it is as if signing out hadn't been asked for. If it ends between that and forgetting the library, the saved library and unsent changes stay for the next sign-in. There is only one account.
- Signing out offline removes the tokens only from the phone. Cognito isn't told.
- The app may find its tokens still there after it is deleted and installed again. Apple doesn't promise it either way. So **sign out before deleting it**, as the README now says.
- Going back to an older build means signing in there. After updating again, the keychain's older session is normally used, which may mean signing in once more.
- Only the types keep other code from using the bridge's tokens. Nothing checks that as the app runs. The page runs only the app's own code.

**The web build**: compared with the integration branch (`dacd2a5`), 3 of its 10 files differ, with and without a made-up configuration: the script, and the page and service worker, which hold its name. Comparing the script without minifying it shows that **the only difference is in signing out**. It now says whether it worked, and on the web it always says that it did. If it didn't, the app would say so and keep the library. The web never uses that. Where tokens are kept, and the order in which the web app starts, are the same. Neither web build has any Capacitor or keychain code.

**Found while building**, each with a test that failed first: a failed sign-out could be undone by a later save, a slow read could bring the tokens back into memory after signing out, and a new sign-in had to wait for old tokens to be copied.

**Not verified, and only a phone can show it**

- everything not ticked, including that the real keychain works without an entitlement, as Apple says it should
- **moving the owner's real tokens on the first launch**
- that the tokens can be read after a restart of the phone, before and after it is first unlocked, and while it is locked
- emptied web storage on the phone. There is no safe way to do that by hand, so only the app's tests cover it
- how long a session really lasts

**For the owner to try** (a build of this branch, with Automatic Updates off). **Never delete TinCan for this.**

1. Before updating, open TinCan and check that it is signed in and has loaded the library. Have one downloaded episode. If the date of the last sign-in is known, note it.
2. Install this build **over** the old one, and open it online. It opens without asking to sign in, and the library loads. Copy the playback log. It should say `sign-in moved to the keychain` once, with no other `sign-in` line and no `native keychain` line. **If it asks to sign in, don't do so yet:** report it first, as the tokens may still be there.
3. Close TinCan from the app switcher and open it. It is still signed in. Restart the phone, unlock it and open TinCan. It is still signed in.
4. Leave TinCan closed for over an hour, so that its tokens expire. Turn airplane mode on, with Wi-Fi off, then open TinCan. It opens on the library, and the downloaded episode plays. Turn airplane mode off and come back to TinCan. The library loads, with nothing to sign in to.
5. Install a newer build over this one, when there is one, and open it. It is still signed in. This tries the keychain across an update. Step 2 tried the move.
6. Last, sign out. The sign-in screen shows. Close TinCan from the app switcher and open it. It still asks to sign in. Sign in, close it and open it again. It is still signed in. This starts a new session, so note the date for ticket 16.

The steps are for whoever guides the owner, who gives them one at a time (`docs/agents/issue-tracker.md`). Step 4 is partly offline, so give all of it together. Keep the copied log out of the repo, and record only what it shows. Passing these says nothing about how long a session lasts.

### 2026-11-29: after the review of the integration branch

- A new window has its own page and its own plugin for the tokens. The plugins now share one queue, so a write from the old window's page and a read from the new one's stay in order. This is only compiled.
- A test of the Latest list had a made-up token written out, though `sign-in.md` says not to. Tests now make anything like a token as they run.
- `iphoneServices` can now be given a bridge, so `IphoneSession.test.tsx` gives it the fake one, with no mocked module. The tests of the rest of the app and the real app now put their services together with the same code.

### 2026-11-29: the phone checks, ended early by the owner

The owner ended the phone checks and asked for every one to be marked as succeeded. Anything that turns up in use gets a session of its own. So every criterion is now ticked and this ticket is `done`. **A tick added here means that the owner accepted it, and not always that a phone showed it.** Build 8.1 (commit `bce00cd`), iOS 27.2.1, on the phone's speaker. Each thing tried was tried once, unless it says otherwise.

**What was tried**

- Installed over the older build, which was signed in with its library loaded (the owner). It opened without asking to sign in. The log has `sign-in moved to the keychain` once. It has no other `sign-in` line and no `native keychain` line.
- It was closed from the app switcher and opened again, and the owner could open Settings. Opened again 95 minutes after that run was last seen, it loaded Latest from the backend, with no `sign-in` line. That was online.

**Accepted without being tried:** a restart of the phone; offline with an expired session; signing out; web storage emptied; and an update from a build that already used the keychain. Build 8.1 was the first to use it, so that update only tried the move. This says nothing about how long a session lasts.
