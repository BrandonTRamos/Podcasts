# 05: Play an episode with native audio

**What to build:** On the iPhone app, tapping an episode streams it through native audio, and every control in the app works on it. It keeps playing with the phone locked. This is the first real slice: it brings in the native bridge, the iPhone's player, and the Swift audio plugin grown from the spike. The queue, the lock screen, interruptions and recording while locked come in later tickets. (Spec: Seams, Player, Native audio; stories 20, 21, 25 to 32.)

**Blocked by:** 02, 03

**Status:** ready-for-agent

**Read first:** `docs/iphone/README.md`, and all of `native-audio.md` and `capacitor-and-swift.md` there; ADR 2; and the `Player` interface in `src/services.ts`, whose comments say what `connect` and `setUpcoming` must do. For the human step, `docs/iphone/phone-checks.md`. In particular:

- **Start from the spike**: keep `AudioPlugin.swift`, `QueuePlayer.swift`, `AudioRecords.swift` and `TinCanViewController.swift` in `ios/App/App/`. How to remove the test screen, `AudioSpikePlugin.swift` included, is at the top of `src/audioSpike/index.tsx`. `src/audioSpike/native.ts` goes too, and it holds the TypeScript for the audio plugin. Take what the bridge needs from it first.
- **The web build must not change**: import `@capacitor/core` only as `native-audio.md` says, then compare `dist/` with the build from `main`.
- **iOS can end the web process on its own**: Capacitor then loads the page again while native audio plays on. The new page has to join the player that is already playing.
- **Signing out and back in**: the iPhone's player is also connected at each sign-in, and stopped when disconnected. `src/SigningBackIn.test.tsx` shows what the web's does.
- **`http://` audio**: iOS is expected to refuse it, which has not been tried. Decide what to do with such feeds, and record why.
- **The Latest list**: what is known so far is in `native-audio.md`.

**Human step:** the owner installs a build of this branch from TestFlight and tries it on the iPhone. Stop and say exactly what to try.

- [ ] The iPhone app's services hand the app a player built on native code; the web app's are unchanged
- [ ] All native code is reached through one native bridge, and the shared fakes have a fake of it
- [ ] Tapping an episode streams it through native audio, from its saved position
- [ ] Play, pause, seek, skip back and skip forward by the intervals from Settings, and any speed from 0.5x to 3x, act at once
- [ ] The screens show what the web app's show: episode, position, length, playing, loading until sound comes out, and the existing message when the file cannot be played
- [ ] Speed and skip intervals are remembered between launches
- [ ] The position is saved on pause, when another episode replaces this one, and at intervals while the app is open. A save is also started when the app goes to the background, but may not finish until it comes back: JavaScript can stop within about a second (ADR 2). Ticket 09 makes that place safe
- [ ] A position saved on another device is taken up when this episode is loaded and paused, as on the web
- [ ] A stream that drops picks up again when the network returns, keeping the place
- [ ] Playback continues with the app in the background and the phone locked, and on return the screens show the true position at once
- [ ] The spike's test screen is gone
- [ ] Tests drive the whole app over the fake native bridge: controls reach native code, what native code reports shows on screen, saves reach the backend
- [ ] Swift logic that can be separated from Apple's audio classes has unit tests that run on the macOS runner
- [ ] The Latest list loads from the backend on the iPhone app, not only from its saved copy. In the spike, "Couldn’t load the latest episodes" came and went, and the cause was never found. It is found and fixed, or what was tried is recorded
- [ ] On the phone: an episode plays for about two minutes locked, and each control in the app works. Longer listening is tried in normal use (ticket 02). Result recorded under `## Comments`
