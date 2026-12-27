# iPhone app: notes for agents

Read the matching topic and its rules first. Use `rg -n '^##' FILE` to locate a section. This repo is public. Keep Apple account identifiers and signing files out.

| Change | Read |
|---|---|
| First native task, code locations, [shell decision](../adr/0002-iphone-app-is-a-shell-with-our-own-native-audio.md) | [Overview](overview.md) |
| Bridge, plugins, Swift files, tests, warnings, npm lockfile, sync, page behavior | [Capacitor and Swift](capacitor-and-swift.md) |
| Loading, seeking, speed, recovery, locked phone | [Native audio](native-audio.md) |
| Output picker, calls, alarms, headphones, episode transitions | [Interruptions](interruptions.md) |
| Control Center, headphone buttons, artwork | [Lock screen](lock-screen.md) |
| Streaming engine and effects | [Voice Boost and Smart Speed](voice-boost-and-smart-speed.md) |
| Handoff and advancement | [Native queue](native-queue.md) |
| Completion and starts past the end | [Finished episodes](finished-episodes.md) |
| Stored changes, books, sequential playback | [Listening changes](listening-changes.md) |
| Storage, deletion, repair, iOS guarantees, copy selection, audiobooks | [Downloads](downloads.md) |
| Latest list, pull to refresh, related logs | [Latest and refresh](latest-and-refresh.md) |
| MP3 and MP4 chapters | [Embedded chapters](embedded-chapters.md) |
| Session lifetime, tokens, signing out | [Sign-in](sign-in.md) |
| Log lines, last exit | [Playback log](playback-log.md) |
| Native PR checks, archives, artifact token, shared quota | [Xcode Cloud](xcode-cloud.md) |
| Workflows, setup, renewal | [Signed builds](signed-builds.md) |
| Backup runners, signing, upload, GitHub rules, production config | [Build details](builds-and-signing.md) |
| Before asking the owner to test | [Phone checks](phone-checks.md) |
| Private library rollout, two accounts, invitations | [Onboarding](onboarding.md) |

## Evidence

[Native audio history](native-audio-history.md) covers device and simulator results, locked testing and review. [Download history](downloads-history.md) covers the Swift decision and earlier builds. Use history only to investigate a rule.

“Proven” and “measured” report tests here, on build runners or, where stated, on the owner’s iPhone. Recheck versions and links, especially in the original 2026-11-28 notes. Correct disproved guidance in the same PR.
