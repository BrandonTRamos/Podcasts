# iPhone app: notes for agents

What the code doesn't show. Find your change here, and read only that document. Each one's headings show which part you need.

| If you are changing this | Read |
|---|---|
| Anything native, for the first time: what the app is and where its code lives | [overview.md](overview.md). Why it is a shell is in [ADR 2](../adr/0002-iphone-app-is-a-shell-with-our-own-native-audio.md) |
| The native bridge, a Swift plugin, a Swift file or test, Capacitor's version, npm packages (the lockfile trap), sync, a Swift warning that fails the build, or how the shell behaves as a page | [capacitor-and-swift.md](capacitor-and-swift.md) |
| How audio loads, moves, pauses, changes speed or recovers, or what runs while the phone is locked | [native-audio.md](native-audio.md) |
| Calls, alarms, lost headphones, or the pause as one episode ends and the next starts | [interruptions.md](interruptions.md) |
| The lock screen, Control Center, headphone buttons or their picture | [lock-screen.md](lock-screen.md) |
| Voice Boost, Smart Speed or the streaming engine | [voice-boost-and-smart-speed.md](voice-boost-and-smart-speed.md) |
| How the queue moves on in native code, or is given to it | [native-queue.md](native-queue.md) |
| Which ends count as finished, or a start past a file's end | [finished-episodes.md](finished-episodes.md) |
| Listening changes stored on the phone, their file's format, books, or sequential playback | [listening-changes.md](listening-changes.md) |
| Downloads: what is kept, **everything that deletes a file**, damaged records, what iOS promises, which copy is played, or downloaded audiobooks | [downloads.md](downloads.md) |
| The Latest list or pulling to refresh, or reading their log lines | [latest-and-refresh.md](latest-and-refresh.md) |
| Chapters read from an MP3 or MP4 | [embedded-chapters.md](embedded-chapters.md) |
| Sign-in, how long a session lasts, tokens, or signing out | [sign-in.md](sign-in.md) |
| A line in the playback log, reading the log, or how the last run ended | [playback-log.md](playback-log.md) |
| Xcode Cloud, native PR checks, internal archives, the artifact token or shared quota | [xcode-cloud.md](xcode-cloud.md) |
| The build and release workflows, setting up signing, or renewing a certificate | [signed-builds.md](signed-builds.md) |
| Runners, signing or upload in detail, GitHub's rules, or production's configuration | [builds-and-signing.md](builds-and-signing.md) |
| Nothing yet: you need the owner to try a build on their iPhone | [phone-checks.md](phone-checks.md) |
| Who can use the app: private library rollout, the two-account phone check, or inviting a listener | [onboarding.md](onboarding.md) |

**History is evidence only.** Read it to check or question a rule, and never take a rule from it.

| History | What it has |
|---|---|
| [native-audio-history.md](native-audio-history.md) | What the owner's iPhone and a simulator did in ticket 02, iPhone settings for a locked test, and follow-ups from the review |
| [downloads-history.md](downloads-history.md) | Why we wrote our own Swift, and what earlier builds did and left on the phone |

"Proven" and "measured" mean run here, on GitHub's runners or, where it says so, on the owner's iPhone. Everything else comes from the linked sources, as of 2026-11-28. Check versions and links again before relying on them. When a ticket proves something here wrong, correct it in that ticket's pull request. Nothing that identifies the Apple account, and no signing file, belongs here: the repo is public.
