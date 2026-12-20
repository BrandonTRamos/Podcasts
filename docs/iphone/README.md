# iPhone app: notes for agents

What tickets 01, 02, 05 to 11 and 13 to 15 found out that the code doesn't show. Read what your ticket needs before you start. What the app is and where its native code lives is in [overview.md](overview.md), and how it is built and released in [signed-builds.md](signed-builds.md), and the choice of a shell is in ADR 2.

- [capacitor-and-swift.md](capacitor-and-swift.md): versions, the lockfile trap, sync, local Swift plugins, **adding to the native bridge**, with which native code outlasts the window and which commands name their episode, **Swift unit tests**, **why a Swift warning fails the build**, npm plugins, and how the shell differs as a page.
- [builds-and-signing.md](builds-and-signing.md): runners, signing, upload, GitHub's rules and production's configuration.
- [native-audio.md](native-audio.md): **what the owner's iPhone did**, iOS 27's audio changes, speed limits, knowing that the phone is locked, the web build that was, **choices in the plugin** (plain `http`, retries), what a simulator measured, and **follow-ups from the review**.
- [lock-screen.md](lock-screen.md): **the lock screen and the next button**, and its picture.
- [voice-boost-and-smart-speed.md](voice-boost-and-smart-speed.md): **Voice Boost** and **Smart Speed** (streaming sample-buffer PCM engine, standalone `MTAudioProcessingTap` Voice Boost, retired `AVPlayer` rate-modulation findings, and `smart speed` log telemetry).
- [latest-and-refresh.md](latest-and-refresh.md): **why the Latest list and pulling to refresh failed**, with how to read the log's lines.
- [embedded-chapters.md](embedded-chapters.md): **embedded chapters** (what Apple reads from an MP3 and an MP4).
- [interruptions.md](interruptions.md): **interruptions and lost output**, what Apple says and what is still a guess, how to read the log after a call or an alarm, and what happens **as one episode ends and the next starts**.
- [listening-changes.md](listening-changes.md): **the changes stored on the phone**, books and sequential playback, how they reach the backend, and their file's format and how to add to it.
- [finished-episodes.md](finished-episodes.md): **which ends count** and how one could still be missed, and starts past a file's end.
- [native-queue.md](native-queue.md): **the queue in native code**: how it moves on, why Apple's player doesn't by itself, when it waits to be given, and what `AVQueuePlayer` did on a Mac.
- [downloads.md](downloads.md): **why we wrote our own**, what iOS does and doesn't promise, what is kept on the phone, **everything that deletes a file**, what earlier builds left (the owner's choice), damaged records, how the player picks a stored copy, and how to read a download in the log.
- [sign-in.md](sign-in.md): **how long a session can last**, where the tokens are kept, why a keychain that can't be read isn't being signed out, how they were once moved from web storage, signing out, and **keeping tokens out of logs**.
- [playback-log.md](playback-log.md): **how to write a line from Swift**, how to read the log, how the last run ended, and what iOS does and doesn't say of that.
- [phone-checks.md](phone-checks.md): how to get a ticket's build onto the owner's iPhone, and how to run a check with them.
- [onboarding.md](onboarding.md) covers private library rollout, the two-account phone check and internal listener invitations.

"Proven" and "measured" mean run here, on GitHub's runners or, where it says so, on the owner's iPhone. Everything else comes from the linked sources, as of 2026-11-28. Check versions and links again before relying on them. When a ticket proves something here wrong, correct it in that ticket's pull request. Nothing that identifies the Apple account, and no signing file, belongs here: the repo is public.
