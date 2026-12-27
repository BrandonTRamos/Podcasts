# Phone checks with the owner

For any ticket with a step on the iPhone. Also follow "Guiding the owner" in `docs/agents/issue-tracker.md`.

## Get the ticket's build onto the iPhone

1. Push the `ticket/*` branch, open its pull request as a **draft**, and wait for its checks to pass. `iphone.yml` compiles the Swift there.
2. Ask the owner to start the build: Actions → [iPhone release](https://github.com/BrandonTRamos/Podcasts/actions/workflows/iphone-release.yml) → **Run workflow** → change **Branch: main** to the ticket's branch → the green button. It is easy to leave it on `main`: that has happened twice.
3. Check it yourself, with `gh run list --workflow iphone-release.yml`: the run's branch must be the ticket's, and its commit the latest. Then watch it. The first four took 3 to 4½ minutes, and TestFlight then offered build 5.1 within about 2 more. A build from `main` takes longer when it has to wait for the Amplify deploy.
4. Find the build number in the run's log. Apple numbers the builds that Xcode Cloud makes, with a whole number unrelated to the run's: run 99 made build 121. The log says "TestFlight confirmed internal distribution for 121". Only a build that GitHub signs and uploads is `<run number>.<attempt>`, such as `5.1`. Ask the owner to update only when TestFlight shows that number. If it shows another, the right one may still be processing, or be under Previous Builds. TestFlight can show a newer build than the one installed.
5. **Automatic Updates** (TestFlight → TinCan's page → App Information) must be off during a check, or a build from `main` can replace the test one. It was turned off on 2026-11-29 for ticket 02, and at the time of writing it had not been turned back on. So ask first. Once a ticket's pull request has merged, ask for it back on, and for it off again before the next ticket's build. Ticket 16 needs it on for one of its checks.

Never ask the owner to delete TinCan: that deletes what the app has stored. In TestFlight the app is called "TinCan Podcasts BR", as "TinCan" was taken. On the home screen it is TinCan.

**A ticket build uses production’s backend.** The [configuration check](builds-and-signing.md#productions-configuration) stops signing if production lacks a field selected by the client. If the client asks for a field production lacks, Amplify throws while it builds the query, and the app shows a white screen. That happened on 2026-12-02 with build 17.1 (chapters and transcripts, `Episode.transcriptKind`). For such a ticket, check on the build from `main` after its pull request has merged: that build waits for production. If a test build goes white, have the owner install the last `main` build from Previous Builds.

## Run the check

- **About two minutes locked is the most to ask for.** An hour locked was planned for ticket 02, and the owner turned it down. Don't plan it again. Longer listening and long pauses are tried in normal use, with the phone free to use, and a problem found there is dealt with then.
- Face ID can unlock the phone at a glance, even while it is being locked. Ask the owner to point the screen away while locking it, then leave it face down. Face ID can stay on.
- Do Not Disturb doesn't silence alarms.
- What Apple says of Face ID, passcode and TestFlight settings is in [native-audio-history.md](native-audio-history.md#iphone-and-testflight-settings-for-a-locked-test-apples-pages-read-2026-11-28). If a check pauses unexpectedly, look at [what others reported](native-audio-history.md#reported-by-others-not-verified-read-only-as-search-summaries-apples-forum-blocks-automated-reading) first.
- With the phone in airplane mode, the owner may not be able to reach you. Give those steps all together, and the timed ones too.
- Ask what they heard and saw, and for the app's own records where there are any. Copied records can be long and may hold show titles. Don't commit them: this repo is public. Record only what they show. The same goes for screenshots, which can hold personal things.
- Go by the records' times, not by a summary of them. Say what a check did **not** show, and how long it really lasted.

## Afterwards

Record the results under the ticket's `## Comments`, and only then tick its phone criteria. Push what you record in one go: each push to the pull request makes another unsigned build. A push that changes only documents doesn't need a new signed build. Check that with `git diff --stat <the commit tested> HEAD`.
