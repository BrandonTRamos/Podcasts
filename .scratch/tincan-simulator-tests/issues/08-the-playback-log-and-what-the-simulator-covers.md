# 08: The playback log, and what the simulator covers

**What to build:** In the simulator, a flow plays an episode, opens the playback log in Settings, and finds native code's lines in it. It then quits the app, opens it again, and reads how the last run ended. With that the nine flows are complete, and the notes are brought up to date: which behaviours the simulator now covers, which only the owner's phone can show, and what a new part of the native bridge owes the simulator. (Spec: flow 9, "Notes"; stories 24, 25, 38, 39, 44, 45.)

**Blocked by:** 06, 07

**Status:** ready-for-agent

**Read first:** `docs/iphone/playback-log.md`, all of it: how the log is read, how the last run ended, and what iOS does and doesn't say of that; the simulator note and the pull requests of tickets 04 to 07; `docs/iphone/phone-checks.md`; in `docs/iphone/capacitor-and-swift.md`, "Adding to the native bridge"; the client tests of the playback log and of Settings, which are the flow's model.

- [ ] Flow 9: the flow plays an episode for a few seconds, opens the playback log, and finds lines that native code wrote for that play, naming the episode
- [ ] Flow 9: the flow quits the app and opens it again. The log says how the last run ended, as the playback-log note describes for an app that was ended
- [ ] The phone-checks note lists the behaviours the simulator now covers, and those it can't: the lock screen, interruptions, lost output and listening while locked. A phone check asks the owner only for the second kind
- [ ] The note on adding to the native bridge gains a step: a new part gets a flow, or a line in an existing one, and anything it stores is added to the fresh start
- [ ] The simulator note is complete: how the simulator's build differs, how to add a flow, how to choose and add a library, what the fresh start deletes, how to make a failure on purpose, how to read a failed run from what the job keeps, and what a simulator can't show
- [ ] The simulator note gives how long the job took over the pull requests of tickets 04 to 08, and names every test that was reported as flaky. If the job runs well past 15 minutes, or a flow is flaky, the pull request says what would fix it
- [ ] The README says what the job runs, and that it is not a phone check
- [ ] Every flow in the spec's list is there, and every story in the spec is met or named in the pull request as not met, with why
- [ ] `npm run check` is green, and every iPhone job passes

## Comments
