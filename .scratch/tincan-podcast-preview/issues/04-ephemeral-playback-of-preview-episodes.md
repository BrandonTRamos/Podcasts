# 04: Ephemeral playback of preview episodes

**What to build:** Let the owner stream-play preview episodes directly from `PreviewScreen` and from preview `EpisodeScreen` (including show-notes timestamp seeks) through the normal mini player and now-playing screen, with show-notes chapters and iPhone embedded chapters, while keeping preview playback strictly ephemeral—no saved listening state, no In Progress, no queue/download/add/mark-played actions, no app-relaunch restoration, and zero Swift changes on the **iPhone app**. (Spec: "Ephemeral playback and preview episode screen"; stories 12–18, 24.)

**Blocked by:** 03

**Status:** ready-for-agent

**Read first:** `.scratch/tincan-podcast-preview/spec.md` (Implementation Decisions); `src/SignedInApp.tsx`, `src/NowPlaying.tsx`, `src/chapterSources.ts`, `src/EpisodeScreen.tsx`, `src/iphonePlayer.ts`, `src/listening.ts`, `src/Playback.test.tsx`, and `src/IphoneListening.test.tsx`.

- [ ] On `PreviewScreen`, each episode row has a Play/Pause circle button and tappable title that stream-play or pause the preview episode; preview `EpisodeScreen` has a working Play button and clickable show-notes timestamps that seek or start ephemeral playback
- [ ] Preview episodes play through the normal `MiniPlayer` and `NowPlayingScreen` with seek, speed, skip, and lock-screen controls
- [ ] `NowPlayingScreen` uses the preview episode's in-memory `showNotes` for show-notes chapters and skips `data.getPublishedChapters` and `data.getShowNotes` for preview episodes; iPhone `embeddedChapters` continue to work automatically
- [ ] Tapping Info in `NowPlayingScreen` while a preview episode is loaded opens its preview `EpisodeScreen` with its in-memory `showNotes` (no backend fetch, no Download control, no Transcript pill)
- [ ] `saveListeningState` and `takenFromQueue` no-op for preview episodes (identified via `isPreviewPodcast` / `isPreviewEpisode`), so `listening.update` and `data.saveEpisodeState` are never called and preview episodes never appear in In Progress
- [ ] On the **iPhone app** (JavaScript only, zero Swift changes), native `StoredChange` records emitted by Swift for a preview episode are cleared automatically via `changes.remove` (since `listening.whenSaved` resolves immediately) without ever writing to `DataApi`
- [ ] `SignedInApp` never writes a preview episode to `LAST_EPISODE_KEY`, never persists its place via `keepPlace` (and `takeKeptPlace` ignores any preview `podcastId`), and never watches `useEpisodeStates` for a preview `podcastId`
- [ ] Offline, Play buttons and timestamp seeks for preview episodes are disabled with `Not available offline`, while cached descriptions and show notes remain readable
- [ ] Subscribing to a podcast while one of its preview episodes is playing leaves playback running uninterrupted (ephemeral for that play session)
- [ ] Finishing a preview episode advances to the upcoming queue normally when episodes are queued
- [ ] Web client tests cover playing/pausing from `PreviewScreen`, MiniPlayer + Now Playing controls, show-notes chapters without `getPublishedChapters`/`getShowNotes`, Info from Now Playing, timestamp seeks, offline disabled state, uninterrupted subscribe mid-play, zero `saveEpisodeState` calls, and nothing written to `LAST_EPISODE_KEY`
- [ ] iPhone JavaScript tests (over fake `NativeBridge`) cover playing a preview episode, embedded chapters, and verifying native `StoredChange` records for the preview episode are removed cleanly without calling `saveEpisodeState`
- [ ] Existing playback, chapters, listening, offline, and iPhone suites pass with no unintended changes
- [ ] `npm run check` is green
