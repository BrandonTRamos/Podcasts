# 2. The iPhone app is a native shell around the web code, with our own native audio

Status: accepted (iPhone app, ticket 02, the native audio spike)

## Context

iOS decides when a web page may play, load and stay alive in the background, and the installed web app could not be made reliable. A rewrite of the screens in React Native would give native audio, but would mean a second set of screens. A native shell (Capacitor) keeps one set, if native audio in it carries on while the phone is locked. The owner has no Mac, so every Swift change costs a cloud build and a TestFlight install.

Ticket 02 tried the shell on the owner's iPhone (build 5.1, iOS 27.2.1, Bluetooth output). Its comments have the details.

| Question | Measured |
| --- | --- |
| Does the next item start by itself while locked? | Yes, once, with 0.0 s of silence, 54 s into a 79 s unbroken lock |
| How long did it play locked? | 79 s was the longest unbroken lock tried |
| Does an item still loading when the phone is locked start? | Yes, 2.4 s after the lock. One valid try, on an item that took 3.7 s to load |
| Does a stored file play at 3x and 0.5x? | Yes: 2.99x over 48 s, and 0.52x over 29 s. Each was partly locked |
| Does JavaScript run while the phone is locked? | No. It stopped within about a second of the app leaving the foreground, while native audio played on |
| How long does a Swift change take to reach the phone? | About 2 minutes to compile. About 7 from starting a signed build to opening it on the phone |

No player errors were recorded in any check, and no cloud build failed.

## Decision

- The iPhone app stays a Capacitor shell around the same built files as the web app. The screens are not rewritten.
- Audio on the iPhone is our own small Swift plugin around Apple's queue player, not a community or paid one. The spike's plugin is its start.
- Native code never waits for JavaScript. Anything that must happen while the app is in the background is done natively, and JavaScript catches up when it next runs.
- Swift is written without a local compiler, through cloud builds. The owner has found that tolerable.

## Consequences

- **Longer listening was not measured.** The first plan was an hour locked. Leaving the phone untouched for that long was not practical, so the owner chose a check of about two minutes, and the longest unbroken lock tried was 79 s. Longer playback is tried in normal use, and a problem found there is dealt with then. It could mean redoing work built on this decision. Revisit the decision if native audio can't be made reliable over longer listening.
- Slow connections, and swiping the app away while it plays, were not tried on the phone either. The on-device check (ticket 16) tries starting while locked again.
- JavaScript can't be relied on to finish anything as the app leaves the foreground, such as a save to the backend.
- On the phone, the lock was reported before the app left the foreground. The app was then briefly reported active again before it went to the background. So neither a lock nor one "active" says that the app has left or come back.
- A publisher can send a different file each time, probably because of its adverts: the stream and the stored copy of one episode differed by 28 s. So the same position can be a slightly different place in each.
