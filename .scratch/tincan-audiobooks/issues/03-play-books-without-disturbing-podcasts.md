# 03: Play books without disturbing podcasts

**What to build:** Open a book from Library and listen through Now Playing, the mini player and the lock screen. Move between books and podcasts without changing the podcast queue or losing podcast preferences.

**Blocked by:** 02: Stream audiobooks directly from Thor

**Status:** ready-for-agent

**Spec stories:** 4, 13, 16, 21–24, 32–34. Ticket 04 persists the book's place. Ticket 05 adds chapter context.

- [ ] Treat a book as a distinct playable item. Opening another book saves and pauses the outgoing episode when applicable, then loads the selected recording paused. Reopening the loaded item preserves playback intent. Report absolute position, duration and successful seeks to the app and native listening change handling.
- [ ] Show cover, title and author in the shared player views as space allows. Provide book details in place of episode actions. Play, pause, whole-book seeking and the configured skip intervals work from the player. Closing it returns to the previous screen with mini player controls.
- [ ] Book speed starts at 1× and is remembered independently. Use the standard player with Smart Speed off for books. Return to the episode at its saved place with the previous podcast speed and effects.
- [ ] Keep lock-screen metadata, position, speed, transport controls and interruption recovery correct while JavaScript is suspended. Paused playback stays paused after an interruption.
- [ ] Suppress podcast prefetch, dequeue and advancement during book playback. Remote Next, a failed load, a natural end and stale player callbacks leave the queue untouched. Normal podcast advancement works again after returning to an episode.
- [ ] Show unsupported, unavailable and expired-session states with the appropriate retry or reconnect action. Disconnect or sign-out stops book playback and clears private player details without disrupting an active podcast.
- [ ] Test Library → book → mini player → podcast through the complete app. Exercise native remote controls, route loss, interruption, end, failure and rapid switching with a nonempty queue. Retain regression coverage for episodes, downloads, previews and podcast effects.
