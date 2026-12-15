# TinCan sequential playback on iPhone

Status: ready-for-agent

[Open the approved interactive iPhone mockups](mockups.html) · [Screen references in both themes](#approved-iphone-mockups) · [Testing decisions](#testing-decisions)

## Problem Statement

I want to pick a starting episode and listen through a podcast in release order, even if I have already heard some of it. Today I have to find the next episode in a newest-first list or build a queue by hand. If I start far back in a show, the library may contain only one episode from that period and the latest hundred. I do not want TinCan to jump over the intervening episodes.

I also listen to other things. I want to return to each show at exactly the right episode and time, without rebuilding my queue or losing my place when I play something else.

## Solution

Choose **Play from here** from an episode’s menu. TinCan starts at 0:00 and plays the rest of that podcast in publication order. **Playing in order** in Now Playing identifies the mode and shows what follows. The manual queue stays intact.

Each podcast remembers its own place. Tap **Continue listening** on the podcast page to resume it on any iPhone signed into the same TinCan account. When the latest episode finishes, playback stops. After more arrive, **Continue listening** starts with the first new release.

### Approved iPhone mockups

The approved mockups define the appearance of the new controls. Use the existing TinCan components, typography, colors, spacing and behavior for everything else. The interactions below and the user stories define the playback rules. The mockup uses a fictional podcast, fixed times and simulated controls. It does not play audio or perform synchronization.

Open the linked screen in the interactive mockup and use **Dark** and **Light** to compare themes. Each PNG below is a capture of the same design. Include the relevant screen links and captures in every implementation ticket, including tickets where the visible result depends on native or backend work.

| Screen | What to reproduce | Dark | Light |
| --- | --- | --- | --- |
| [01 · Start here](mockups.html#start) | First action in the existing episode menu, with the sequence icon and filled accent treatment. | [PNG](screens/start-dark.png) | [PNG](screens/start-light.png) |
| [02 · Now Playing](mockups.html#playing) | A divider below the transport, **Playing in order**, next title and a distinct Next button. Keep speed and Queue below. | [PNG](screens/playing-dark.png) | [PNG](screens/playing-light.png) |
| [03 · Resume a show](mockups.html#resume) | A **Continue listening** card below the show heading and above the episode tabs. Include the title, elapsed time, duration when known, play control and menu. Show the sequence in the restored mini player. | [PNG](screens/resume-dark.png) | [PNG](screens/resume-light.png) |
| [04 · Offline](mockups.html#offline) | Identify the unavailable episode, explain that the place is safe, and offer **Retry** and **Skip episode**. Adapt the reason to the actual failure. | [PNG](screens/offline-dark.png) | [PNG](screens/offline-light.png) |
| [05 · Change the start](mockups.html#replace) | Name the proposed start and the place it will replace. Offer **Play from here** and **Cancel**. | [PNG](screens/replace-dark.png) | [PNG](screens/replace-light.png) |
| [06 · Clear the sequence](mockups.html#clear) | Put **Clear sequential playback** in the menu beside the saved place on the podcast page. | [PNG](screens/clear-dark.png) | [PNG](screens/clear-light.png) |
| [06 · Confirm clearing](mockups.html#confirm-clear) | Explain the effect on the selected show and on the episode currently playing. Offer a destructive confirmation and **Cancel**. | [PNG](screens/confirm-clear-dark.png) | [PNG](screens/confirm-clear-light.png) |
| [07 · Caught up](mockups.html#caught-up) | The finished player shows **Caught up** with no next episode or enabled Next action. | [PNG](screens/caught-up-dark.png) | [PNG](screens/caught-up-light.png) |
| [08 · New release](mockups.html#new-release) | The card returns with the first new episode, **New episode** and 0:00. | [PNG](screens/new-release-dark.png) | [PNG](screens/new-release-light.png) |

<a href="mockups.html#start"><img src="screens/start-dark.png" width="210" alt="Play from here in the episode menu"></a>
<a href="mockups.html#playing"><img src="screens/playing-dark.png" width="210" alt="Playing in order with the next episode"></a>
<a href="mockups.html#resume"><img src="screens/resume-light.png" width="210" alt="Continue listening and the mini player"></a>

## User Stories

### Starting and listening in order

1. As a listener, I want **Play from here** in the menu of a playable library episode, so that I can start a sequence wherever I find that episode.
2. As a listener, I want regular Play to keep working as it does today, so that listening to a single episode remains familiar.
3. As a listener, I want my selected episode to start at 0:00 even if I previously stopped halfway through it, so that I hear it from the beginning.
4. As a listener, I want each later episode of the same podcast to start automatically in publication order, so that I can follow the story without using my phone.
5. As a listener, I want every subsequent episode to start at 0:00, including played and partially heard episodes, so that my prior history never skips content.
6. As a listener, I want the full order to apply even when I started from a search, a filtered list or a newest-first view, so that the visible list cannot change what comes next.
7. As a listener, I want **Playing in order** and the next episode’s title in Now Playing, so that I can tell what will happen at the end.
8. As a listener, I want playback to advance with the screen locked or the app in the background, so that I can keep listening hands-free.
9. As a listener, I want Next in the app, on the lock screen and through headphones to advance one episode in the sequence, so that each control does the same thing.
10. As a listener, I want skipping to leave an unfinished episode unplayed, so that my history reflects what I finished.
11. As a listener, I want my existing playback speed, effects, time skips and chapter controls to work during a sequence, so that I can listen as usual.

### Queue and listening history

12. As a listener, I want my manual queue to keep its entries and order throughout sequential playback, even when the same episodes appear in both, so that I can return to it later.
13. As a listener, I want sequential playback to update normal episode progress and mark natural completions as played, so that my library stays accurate.
14. As a listener, I want to play any episode normally, including the episode in my saved sequence, without changing the sequence’s position, so that I can listen out of order.
15. As a listener, I want to switch to another podcast or audiobook without the old sequence advancing, so that only the item I chose controls playback.

### Saving and resuming

16. As a listener, I want a separate episode and timestamp for each podcast, so that I can alternate between shows over many sessions.
17. As a listener, I want **Continue listening** near the top of the podcast page with the saved title and time, so that I can find my place at a glance.
18. As a listener, I want one tap to resume from the saved timestamp with the next episode still lined up, so that I do not have to start over.
19. As a listener, I want a cold launch after sequential playback to restore the mini player paused in the same mode, so that I can choose when audio resumes.
20. As a listener, I want to keep my place after seeking, pausing, an interruption or a relaunch, so that I do not lose listening time.
21. As a listener, I want to confirm a different starting episode before losing my old place, so that an accidental tap is reversible.
22. As a listener, I want to cancel a replacement without changing playback or my saved place, so that I can safely reconsider.
23. As a listener, I want to clear one podcast’s saved sequence with confirmation, so that I can remove it without affecting my history, queue or other shows.
24. As a listener, I want a playing episode to finish after I clear its sequence and then stop, so that the change neither cuts off audio nor starts my queue.

### Archive, offline listening and failures

25. As a listener, I want to start from an older episode I found and added through feed search, so that my starting point can predate the initial library window.
26. As a listener, I want TinCan to find the full available order upfront, so that episode 20 leads to 21 even if the next saved episode is 401.
27. As a listener, I want missing older episodes saved to my library only as I reach them, so that starting a sequence does not flood my library.
28. As a listener, I want an episode present in both the feed and my library to play once, so that I do not hear duplicates.
29. As a listener, I want to keep listening offline through consecutive downloads, so that losing connectivity does not break a sequence I can still play.
30. As a listener, I want to control my downloads, so that starting a sequence never automatically downloads the backlog.
31. As a listener, I want playback to stop at the first unavailable episode with my place preserved, so that a missing download or failed stream cannot cause a silent jump.
32. As a listener, I want **Retry** to attempt the blocked episode again, so that I can resume after connectivity returns.
33. As a listener, I want **Skip episode** to advance only by my choice, so that I can continue despite an unavailable episode without marking it played.

### Catching up and switching devices

34. As a listener, I want playback to stop at the newest episode and show **Caught up**, so that nothing else plays unexpectedly.
35. As a listener, I want **Continue listening** to disappear while caught up, so that I am not offered a replay of the episode I finished.
36. As a listener, I want the first of several new releases to become my next episode, so that I can return after a break without gaps or automatic playback.
37. As a listener, I want saved places, replacements, clears and caught-up status to follow my TinCan account, so that I can switch phones or reinstall after syncing.
38. As a listener, I want offline progress to survive a restart and sync when I reconnect, so that I can resume without an active connection.
39. As a listener, I want older delayed changes to respect newer decisions, so that a late save cannot undo a rewind, replacement or clear.
40. As a listener sharing an iPhone, I want my sequences and episode data to stay private to my account, so that another listener can follow the same podcast independently.
41. As a listener, I want to see and operate the same controls in both themes with long titles and larger text, so that essential actions remain readable and accessible.

## Implementation Decisions

### Starting, switching and stopping

- Use the existing episode menu for playable library episodes. For an unsaved feed-search match, keep the existing Add step. Preview episodes remain ephemeral. Leave the actions on regular Play, the queue and audiobooks unchanged.
- Keep the active playback mode separate from the saved position of each podcast. A listener can have several saved sequences and only one active player. Opening an unrelated screen does not change the mode. Starting other audio saves the previous position and hands control to the new selection.
- **Play from here** starts at zero. Ask for confirmation before replacing a saved position with a different episode. Cancel leaves both the player and saved position unchanged. **Continue listening** and the restored mini player resume the saved timestamp. Never use a regular episode resume point to choose the start time in a sequence.
- Give the native iPhone player the sequence and its order independently of the manual queue. Ordinary queue edits and incoming queue updates must not replace the active sequence. Never enqueue the sequence, emit queue-removal changes for it, reorder the manual queue or consume an overlapping queue entry. When regular playback returns, use the current manual queue.
- Preserve native playback while JavaScript is suspended, including natural ends, app and remote Next, pausing, interruptions, routing, streaming, downloaded audio and both playback engines. Use the native player as the source of actual playback position. Do not require the screen to wake between episodes. Keep episode Next distinct from the existing timed skips and chapter navigation.
- Save normal listening changes for progress and natural completion. A skip advances one place without marking the skipped episode played or erasing a preexisting played flag. Save only the fields associated with that action. Ignore stale callbacks from an earlier selection or account.
- On confirmed clear, remove only that podcast’s sequential playback position. In an active sequence let the current episode finish with normal history updates, cancel further advancement and stop at its end. A later checkpoint or end event from that playback must not recreate the cleared position. Clearing a different show must not interrupt the current player.

### Episode order and availability

- Assemble the complete available order at the start from the listener’s saved episodes and the publisher’s current feed. Use the authenticated subscription to resolve the feed. Preserve the existing ownership checks, feed URL protections and episode identity. Deduplicate by stable episode identity. Use publication time, not titles, episode numbers, played flags, list filters or queue positions. Preserve a stable order for equal dates and episodes lacking dates, including after a refresh.
- Separate obtaining the order from keeping episodes and downloading audio. Fetch lightweight episode information across all necessary pages. Neither the initial subscription window nor the feed-search result limit defines the sequence. Do not bulk-create library entries or place archived episodes in Recently Added just to determine order.
- Save a missing episode when reached, including during locked playback. Preserve enough information for native playback and durable reconciliation when JavaScript resumes. Make keeping an episode and replaying its subsequent listening changes safe to retry. A failed save must not lose the episode’s identity or advance past it silently.
- Reuse the last known order and existing downloads offline. A later downloaded episode cannot bypass an earlier unavailable one. If the order cannot be established, preserve the listener’s place and allow a retry. Do not present an incomplete lookup as proof the show has ended.
- On a load failure retain the blocked episode and the last confirmed timestamp, or zero for a newly reached episode. **Retry** targets that episode. **Skip episode** selects the immediate successor when known and applies the same rules as Next. Repeated failures must not cascade through the sequence or fall through to the manual queue.
- On natural completion of the final available episode, retain its identity as the caught-up boundary and stop. Hide the resume card while caught up. On subsequent refresh, offer the first release after that boundary at 0:00. If 51–53 have appeared since 50, offer 51. Never start playback on refresh alone.

### Persistence and privacy

- Keep a separate sequential playback position per authenticated listener and podcast. Represent an in-progress position, a caught-up boundary and an explicit clear distinctly. Retain the episode identity, confirmed position and change time needed to restore and reconcile them. A regular episode history update must never write the saved sequence position.
- Extend the existing durable native listening-change and acknowledgment flow. Checkpoint during playback and capture pauses, completed seeks, interruptions, switches, skips, ends, replacements and clears. Restore pending changes before adopting older remote values. Do not overwrite a surviving live player with a stale screen snapshot. After a cold start, restore the last active sequence paused without changing the existing launch tab behavior.
- Follow ADR 1’s device change-time rule independently per listener and podcast for sequence changes. Preserve the existing per-episode rules for listening history. Replaying an older offline update cannot revive a cleared or replaced sequence. A deliberate newer rewind wins over an older position further along. Keep unacknowledged changes retryable across restart.
- Enforce ownership on authenticated reads, writes, feed access and synchronization. Scope local state, pending changes and cached order to the signed-in listener and subscription. Respect existing account-switch, sign-out and unsubscribe cleanup. Do not expose feed credentials in logs or errors. Keep existing subscriptions, history, downloads, manual queues and audiobook data intact on upgrade.

### Presentation

- Use the [approved iPhone mockups](#approved-iphone-mockups) for hierarchy, copy and placement. Use the show and episode names supplied by the library. The sample numbers and dates are illustrative. Accommodate long titles, unknown durations, both themes, safe areas, large text and accessible control names.
- Show the saved sequence on its podcast page even after another show has taken over the mini player. When the last active sequence is restored, the mini player identifies **Playing in order**. Keep the existing tab bar, player controls and Queue access.

## Testing Decisions

Test behavior at the highest existing boundary that can observe it. Assert what listeners see and hear, which episode is selected, where it starts, what survives relaunch, and which account can read a result. Avoid assertions about component structure, private methods or incidental call order.

1. **Complete iPhone app.** Follow the existing queue, listening, last-episode, search, background and account-switch tests. Drive the app through the screen with its iPhone service assembly, fake device, native bridge and data service. Exercise the approved screens in both themes. Start 42 partway through its regular history, finish it, play previously completed 43 from zero, and advance to 44. Include a queued 43 and assert that the entire manual queue remains intact. Check that plain Play on the same episode leaves the sequence alone. Switch to another show and a book, reopen, resume at 15:30, replace, cancel, clear while playing, and finish without restarting the queue.
2. **Native playback.** Extend the existing Swift queue player, upcoming queue, stored changes, interruption, failure and engine tests with controlled audio and remote commands. Suspend JavaScript across multiple advances. Verify natural end versus skip, correct Now Playing identity and elapsed time, checkpoints, no stale queue take, active clear, late callbacks, interrupted audio, cold restoration, effects and downloads. Include a failed successor followed by a playable download. Check Retry, explicit Skip and restart at the blocked episode.
3. **Feed and account services.** Extend feed search, episode persistence, private-library and conditional listening-save tests. Exercise a feed spanning 20–500 with only 20 and 401–500 saved. Verify 21 comes next, no duplicates, no bulk inserts, and correct behavior across result pages, equal dates, missing dates, partial failures and retries. Check that 50 followed by three releases offers 51. Verify two accounts following the same feed, same-account device changes, offline replay, delayed clears and competing edits. Verify actual authorization and persistence with isolated test data where fakes cannot prove them.
4. **Physical iPhone through TestFlight.** After automated checks, verify the actual build on a phone. Listen through successive locked transitions, use lock-screen and headphone Next, check an interruption, reopen paused, and try consecutive downloads followed by an unavailable episode. Verify recovery, catch-up, queue integrity and resume after sync. Compare the screens with the approved references. Record the build, outcomes and any unverified checks separately from automated results.

## Out of Scope

- Changes to default Play, visible episode sort order, existing manual queue controls or the default launch tab.
- Automatically downloading audio, saving an entire archive to the library, skipping played material, or playing a new release without a listener action after catching up.
- Cross-podcast sequences, multiple saved sequences for one podcast, autoplay for previews or audiobooks, and a web client.
- Recovering episodes absent from both the listener’s library and the publisher’s available feed. TinCan cannot infer missing releases reliably from gaps in title numbers.

## Further Notes

The existing decisions on change ordering, native background audio, the iPhone-only client and private libraries apply throughout. The approved mockups and both sets of captures travel with this spec. Keep links relative so they work in a fresh checkout.

### Proposed ticket coverage

Each row identifies the stories and visual references to include in the corresponding ticket. Dependencies refer to ticket numbers.

| Ticket | Depends on | Stories | Approved screens |
| --- | --- | --- | --- |
| 01 · Play saved episodes in order | None | 1–13 | [Start](mockups.html#start), [Now Playing](mockups.html#playing) |
| 02 · Save and resume each show on iPhone | 01 | 14–20, 38 | [Resume](mockups.html#resume), [Now Playing](mockups.html#playing) |
| 03 · Replace or clear a saved sequence | 02 | 21–24 | [Replace](mockups.html#replace), [Clear](mockups.html#clear), [Confirm](mockups.html#confirm-clear) |
| 04 · Play through gaps in the saved library | 01 | 25–28 | [Start](mockups.html#start), [Now Playing](mockups.html#playing) |
| 05 · Continue offline and recover from failures | 02, 04 | 29–33, 38 | [Offline](mockups.html#offline), [Resume](mockups.html#resume) |
| 06 · Stop when caught up and offer new releases | 02, 04 | 34–36 | [Caught up](mockups.html#caught-up), [New release](mockups.html#new-release) |
| 07 · Sync private positions across devices | 03, 06 | 37–40 | [Resume](mockups.html#resume), [Clear](mockups.html#confirm-clear), [New release](mockups.html#new-release) |
| 08 · Verify the full experience on iPhone | 05, 07 | 1–41 | [All screens in both themes](#approved-iphone-mockups) |

Story 41 applies to every ticket that changes the interface. Each ticket owns the automated checks for its behavior. The final phone check supplements those tests.
