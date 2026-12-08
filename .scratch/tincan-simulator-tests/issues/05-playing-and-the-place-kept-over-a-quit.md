# 05: Playing, and the place kept over a quit

**What to build:** In the simulator, a flow presses play and Apple's player plays a real file from the audio server. The position on the screen moves, holds on a pause, lands where a skip sends it, and moves faster at a higher speed. A second flow quits part-way through an episode, opens the app again, finds its place, and plays on from it. This is the first time the audio plugin runs in a test. (Spec: "The audio stand-in", "The job", flows 3 and 4; stories 3, 4, 8 to 13, 32, 37.)

**Blocked by:** 03, 04

**Status:** ready-for-agent

**Read first:** the spec's "The audio stand-in" and "What makes a good test here"; tickets 03 and 04's pull requests; the simulator note; `docs/iphone/native-audio.md`, for what a simulator measured before, speed limits, and why a position given to JavaScript is never rounded; in `docs/iphone/capacitor-and-swift.md`, "Adding to the native bridge", for how commands and states are matched; `docs/iphone/listening-changes.md`, for how a place reaches the backend and what happens on a relaunch; the client tests of playback, which are each flow's model.

- [ ] The job makes its audio on the runner: tones, from a few seconds to about a minute long, in a format the app plays. No third party's audio
- [ ] The job starts ticket 03's server on those files before the tests, and the flows are given its address through the launch settings
- [ ] Plain http to local addresses is allowed in the simulator's build alone, by a change the job makes to its own checkout. The committed app settings never have it
- [ ] The check on the compiled app says that the released app allows no plain http
- [ ] A named library whose episodes' audio is on the audio server, with lengths that match the tones
- [ ] Flow 3: the flow plays an episode, and the position on the screen moves. It pauses, and the position holds. It skips forward and back, and the position lands where each skip sends it. It plays faster, and the position moves faster than the clock
- [ ] Flow 4: the flow plays part of an episode, pauses, and quits the app. Opened again, the app shows the episode at about that place. The flow presses play, and it plays on from there
- [ ] Positions and speeds are checked within wide limits, which the note gives, as real audio is not exact
- [ ] On failure the job also keeps the audio server's record
- [ ] The helper gains what later flows share: opening an episode's actions, playing, reading the position
- [ ] The simulator note says how the audio is made, how a library names it, and what was seen of the player in the simulator that a later flow needs to know
- [ ] A flow that fails because the app is wrong is a finding: its cause is fixed or reported in the pull request, and the flow is not weakened
- [ ] `npm run check` is green, and every iPhone job passes

## Comments
