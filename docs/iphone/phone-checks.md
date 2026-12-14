# Phone checks with the owner

For any ticket with a step on the iPhone. Also follow "Guiding the owner" in `docs/agents/issue-tracker.md`.

**Private library upgrade:** skip the ticket build instructions. Follow the [migration runbook](../library-migration.md) and [upgrade checks](#private-library-upgrade-checks). Never fall back to an older shared-library build after cutover.

## Get the ticket's build onto the iPhone

1. Push the `ticket/*` branch, open its pull request as a **draft**, and wait for its checks to pass. `iphone.yml` compiles the Swift there.
2. Ask the owner to start the build: Actions → [iPhone release](https://github.com/BrandonTRamos/Podcasts/actions/workflows/iphone-release.yml) → **Run workflow** → change **Branch: main** to the ticket's branch → the green button. It is easy to leave it on `main`: that has happened twice.
3. Check it yourself, with `gh run list --workflow iphone-release.yml`: the run's branch must be the ticket's, and its commit the latest. Then watch it. The first four took 3 to 4½ minutes, and TestFlight then offered build 5.1 within about 2 more. A build from `main` takes longer when it has to wait for the Amplify deploy.
4. The build number is `<run number>.<attempt>`, such as `5.1`. Ask the owner to update only when TestFlight shows that number. If it shows another, the right one may still be processing, or be under Previous Builds. TestFlight can show a newer build than the one installed.
5. **Automatic Updates** (TestFlight → TinCan's page → App Information) must be off during a check, or a build from `main` can replace the test one. It was turned off on 2026-11-29 for ticket 02, and at the time of writing it had not been turned back on. So ask first. Once a ticket's pull request has merged, ask for it back on, and for it off again before the next ticket's build. Ticket 16 needs it on for one of its checks.

Never ask the owner to delete TinCan: that deletes what the app has stored. In TestFlight the app is called "TinCan Podcasts BR", as "TinCan" was taken. On the home screen it is TinCan.

**A ticket branch whose backend changes the data model can't be checked on the phone.** Its build talks to the production backend, which doesn't have the new fields yet. If the client asks for a field production lacks, Amplify throws while it builds the query, and the app shows a white screen. That happened on 2026-12-02 with build 17.1 (chapters and transcripts, `Episode.transcriptKind`). For such a ticket, check on the build from `main` after its pull request has merged: that build waits for production. If a test build goes white, have the owner install the last `main` build from Previous Builds.

## Private library upgrade checks

Use only a matching deployed backend and build from `main` for the real upgrade. Never run the schema-changing branch against production or remove the installed app. Do not use production credentials for a two-listener rehearsal.

1. In an isolated installation, start with the old original library, including a pending position, full episode list, queued episode, shelf and download in flight. Interrupt the upgrade between copies. Confirm Retry without proof, then reconnect and verify the same library and listening times. Repeat offline after completion.
2. On that installation, interrupt explicit logout. Verify no login before cleanup; retry, then sign in as an invited listener and set a permanent password. Check Settings, empty Library, Downloads, player, lock screen and exported log. No shelf, book playback or original account data should appear, including after an offline relaunch.
3. Let the first download finish and earlier callbacks arrive. Return to the original account and verify its downloads and server state. Explicit logout forgets local pending changes and disconnects the shelf; test preservation through expiry separately. Reconnect the original shelf only with authorized disposable credentials.

## Run the check

- **About two minutes locked is the most to ask for.** An hour locked was planned for ticket 02, and the owner turned it down. Don't plan it again. Longer listening and long pauses are tried in normal use, with the phone free to use, and a problem found there is dealt with then.
- Face ID can unlock the phone at a glance, even while it is being locked. Ask the owner to point the screen away while locking it, then leave it face down. Face ID can stay on.
- Do Not Disturb doesn't silence alarms.
- With the phone in airplane mode, the owner may not be able to reach you. Give those steps all together, and the timed ones too.
- Ask what they heard and saw, and for the app's own records where there are any. Copied records can be long and may hold show titles. Don't commit them: this repo is public. Record only what they show. The same goes for screenshots, which can hold personal things.
- Go by the records' times, not by a summary of them. Say what a check did **not** show, and how long it really lasted.

## Afterwards

Record the results under the ticket's `## Comments`, and only then tick its phone criteria. Push what you record in one go: each push to the pull request makes another unsigned build. A push that changes only documents doesn't need a new signed build. Check that with `git diff --stat <the commit tested> HEAD`.

### Unsigned private-library simulator check

On pull requests, `iphone-web.yml` builds a separate fixture page on Linux. The simulator job in `iphone.yml` replaces the page, the native entitlement HTTP exchange and both Keychain services only in a disposable copy of the native project. It uses file storage, fixture sign-ins, in-memory data, locally generated media, no external feed or book requests, and no production configuration. The release workflow never uses the fixture page. The job discovers an available iPhone runtime, creates its own simulator, and requires three phase markers across two terminations without uninstalling. It checks a guest-first opening, interrupted journal adoption, stored audio, blocked logout and retry through the app, offline relaunch from saved credentials, forged library claims, stale calls, owner-only shelf controls, queue teardown and the return to the original listener. A missing runtime, missing phase or timeout fails the job.

These checks cannot establish Cognito or AppSync authorization, real Keychain behavior, locked controls, OS suspension or background transfer relaunch. Keep those checks separate. Never use the real installation for destructive sign-out or interrupted-upgrade exercises.
