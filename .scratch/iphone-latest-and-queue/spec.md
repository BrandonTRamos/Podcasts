# TinCan iPhone: simpler Latest and Queue

Status: ready-for-agent

Vocabulary: see `CONTEXT.md` (**Listener**, **iPhone app**, **Manual queue**, **Listening change**, **Sequential playback**).

[Mockups](mockups.html), each screen now and proposed · [Light](screens/light.png) · [Dark](screens/dark.png)

The mockups set the layout of the proposed rows and headers. This text decides behavior, and wins where the two differ. The "Now" side is a redrawing, not a capture. Use the app's existing colors, type, spacing and icons.

## Problem Statement

On Latest, almost everything in an episode's row can be tapped, and the largest target, its title, starts playing it. I scroll through that list with my thumb, so it is easy to start an episode by accident. That also replaces what I was playing, and takes the episode off my queue if it was there. To read about an episode I have to hit a small "i" beside the play button.

In the Queue, each episode takes two lines of controls. I move one by tapping an arrow once for every place, so moving the tenth episode to the top takes nine taps. Few episodes fit on the screen, and nothing says how much listening I have lined up.

On both screens the Settings pill takes a line of its own above the title. When I open an episode from far down a list and come back, my place in the list is lost.

## Solution

Tapping an episode's row opens its show notes, and only a play button plays it. On Latest, that button also says how long the episode is, or how much is left. The "i" goes.

A queued episode is one compact row. I drag its handle to move it, or swipe it left to remove it. Tapping the handle opens a menu with the same actions, so nothing depends on a gesture. The top of the Queue says how many episodes there are and how long they are.

Settings becomes a gear on the title's line. Coming back to a list returns me to where I was in it.

## User Stories

### Opening and playing an episode

1. As a listener, I want tapping an episode's row to open its show notes, so that I can decide whether to play it.
2. As a listener, I want only the play button to start an episode, so that I don't interrupt what I am playing by accident.
3. As a listener, I want the play button large enough to hit with a thumb, so that playing stays one easy tap.
4. As a listener, I want the play button to show an unplayed episode's length, so that I can choose one that fits my time.
5. As a listener, I want the play button to show my progress and the time left in an episode I have started, so that I can pick it up again.
6. As a listener, I want that button to pause the episode while it plays, so that I can stop it from the list.
7. As a listener, I want an episode I have started to carry on from my place, so that the new button plays exactly as the title did.
8. As a listener, I want an episode with no known length to have a button that says Play, so that it is still clearly playable.
9. As a listener, I want to see which episodes are new, played, queued and downloaded, so that the simpler row tells me no less than before.
10. As a listener, I want an episode I can't play offline to say so and still open its show notes, so that a lost connection doesn't make the row dead.
11. As a listener, I want the row to do the same thing wherever the same kind of row appears, so that I don't have to remember which screen I am on.
12. As a listener, I want the podcast and date above the title, so that I can see at a glance what a row is from.
13. As a listener, I want the year left off this year's dates, so that the line is short.
14. As a listener, I want the episode menu to keep all its actions, so that nothing I use today is lost.
15. As a listener, I want scrolling that starts on a row never to open it, so that I can scroll freely.

### Keeping my place

16. As a listener, I want to come back from show notes to the same place in the list, so that I can read several in turn.
17. As a listener, I want show notes to open at their top, so that I don't land part way down them.
18. As a listener, I want my Latest filter kept when I come back from show notes, so that I return to the list I left.
19. As a listener, I want tapping a tab to show that screen from its top, so that a tab always leads to the same place.
20. As a listener, I want my place kept when I open and close Now Playing, so that checking the player doesn't cost me it.

### Arranging the queue

21. As a listener, I want compact rows in the queue, so that I can see more of what is coming.
22. As a listener, I want to see how many episodes are queued and how long they are, so that I know whether they fill a journey.
23. As a listener, I want to drag an episode by its handle to any place, so that one movement does what many taps did.
24. As a listener, I want the drag to start as soon as I move the handle, so that it feels immediate.
25. As a listener, I want the other rows to make room as I drag, so that I can see where the episode will land.
26. As a listener, I want the list to scroll when I drag near its top or bottom, so that I can move an episode a long way.
27. As a listener, I want an interrupted drag to leave the queue as it was, so that a phone call can't reorder it.
28. As a listener, I want to swipe a row left to uncover Remove, so that removing takes little room on the screen.
29. As a listener, I want removing to need a tap after the swipe, so that a stray swipe doesn't lose an episode.
30. As a listener, I want an uncovered Remove to close when I tap elsewhere, scroll or swipe another row, so that it doesn't stay in the way.
31. As a listener, I want tapping the handle to offer Move up, Move down, Remove and View show notes, so that I can do everything without a gesture.
32. As a listener, I want to play a queued episode by tapping its artwork, so that I can jump to it without waiting.
33. As a listener, I want an episode I play from the queue to leave it, as now, so that the queue holds only what is to come.
34. As a listener, I want each move or removal to reach my other devices, as now, so that the queue is the same everywhere.
35. As a listener, I want to rearrange the queue offline, as now, so that it syncs when I am back online.
36. As a listener, I want the queue to stay right if an episode ends or another device changes it while I drag, so that my move doesn't undo that.
37. As a listener, I want an empty queue to say how to add to it, so that I know what to do next.
38. As a listener playing in order, I want the queue to stay a separate list I can still arrange, so that **Sequential playback** is not affected.

### Access and settings

39. As a listener using VoiceOver, I want every control named for its episode, so that I can tell rows apart.
40. As a listener using VoiceOver, I want to move and remove episodes from the menu, so that I don't need to drag or swipe.
41. As a listener using VoiceOver, I want to hear where an episode has moved to, so that I know the move worked.
42. As a listener who has asked for less motion, I want rows to move without sliding, so that the screen is comfortable to use.
43. As a listener, I want Settings as a gear beside the title, so that the list starts higher up.
44. As a listener, I want the gear in the same place on every tab that has it, so that it doesn't jump as I switch.
45. As a listener on a small iPhone, I want titles to wrap and controls to stay whole, so that nothing is cut off.

## Implementation Decisions

### Episode rows

- **One row for every list that shares it.** Latest shares its row with In Progress, a podcast's page and the preview of a podcast. All of them change, as the same row must not play on one screen and open show notes on another. A podcast's page keeps its Add button. Rows in a mixed list keep their artwork.
- **Row tap.** The title is the row's real button and opens show notes. A tap on any other part of the card that isn't a control does the same, as search results already do. The whole row is not itself a button, because buttons can't nest.
- **Play button.** A pill with the play or pause icon, then one of: progress and time left, if started and not played; the length; or "Play", if the length isn't known. An episode started with no known length keeps today's time in. Its touch target is at least 44 points high.
- **Its accessible name** starts with "Play" or "Pause", then the episode's title, then the length or time left. It is a control in its own right, no longer hidden from assistive technology as the play circle was.
- **Beside or below the pill**: New, Played, Queued and Downloaded, as text, wrapping as needed. A running or failed download keeps its line below.
- **Line above the title**: podcast, when the list mixes podcasts, then the date. The year shows only when it isn't the current one, in the listener's time zone. Dates elsewhere don't change.
- **Offline and not downloaded**: the play button is disabled and "Not available offline" shows. The title stays enabled. Show notes that can't load say so, as they do now.
- **The "i" goes** from these rows and from the Queue. It stays on Downloads. The menu and its order don't change, and it keeps View show notes.
- Playing goes through the same action as now, with the same resume position and the same removal from the **Manual queue**.

### Latest

- The heading stays "Latest episodes", and the four filters keep their labels, count and behavior.
- The chosen filter moves up to the app shell, beside the podcast page's tab and search, so that it outlasts the screen. It is kept until the app closes, and isn't stored on the phone.

### Queue

- **Row**: artwork, title, then podcast and length, then the handle. Downloaded and "Not available offline" stay as text under that.
- **Tapping the row** opens show notes, as everywhere else. **The artwork is the play button**, with a play mark drawn on it, named "Play" and the title. It is disabled when the episode isn't available offline. An episode with no picture has the mark on the usual blank cover.
- **Header line**: the number of episodes and their total length, such as "4 episodes · 2 hr 47 min". The total adds the full lengths shown in the rows, before rounding, and takes no account of speed or progress. If any length isn't known, only the count shows. It isn't shown for an empty queue.
- **Handle**: one button. Moving it drags; tapping it opens the menu. A touch that moves no more than the existing slop is a tap. There is no hold first, unlike in the library, because the handle has no other use for movement. Touches on it never scroll the page.
- **Handle menu**, in order: View show notes, Move up, Move down, Remove. Move up is disabled on the first row and Move down on the last. It reuses the existing menu panel.
- **Reuse the library's drag.** The press handling, lifted card, gap, sliding, edge scrolling and settling exist already. Separate what the Queue can share from what is particular to library sections, and let the press start without a hold. Don't write a second drag. The library must behave as it does now.
- **A drop is one move.** It calls the listening store's existing move once, on letting go, so it makes one **Listening change** (two or more only when the store numbers the queue afresh, as now). Dropping an episode where it started makes none.
- **The queue changing during a drag**: rows follow the live queue. The drop is worked out against the queue as it is on letting go, next to the neighbor above it, or else the one below. If neither is still queued, or the dragged episode has left the queue, nothing is moved.
- **Cancelled**: a touch the system takes away, or the app going to the background, puts the row back with no change.
- **Swipe**: a leftward, mostly horizontal movement on a row, other than on its handle, uncovers Remove. Letting go past half of Remove's width leaves it open. Otherwise it closes. A long swipe doesn't remove by itself. One row is open at a time. Any tap elsewhere, a scroll, a drag or a queue change closes it, and that tap does nothing else.
- Until uncovered, Remove is out of reach of the keyboard and VoiceOver. The menu has theirs.
- **Gestures don't compete**: a drag or a swipe never also scrolls, pulls to refresh, or opens or plays the episode. Swipes go left only, which leaves a swipe from the left edge free for going back later.
- **After a move from the menu**, a status announces the title and its new place, such as "Into the White, 2 of 4". Focus stays on that row's handle. After a removal, focus goes to the next row's handle, or the one before, or the heading.
- **Empty**: "Nothing queued. Add episodes from their menu with Play next or Add to queue." Loading and failed messages don't change.

### Settings and place in a list

- **Gear**: the floating Settings pill becomes a round gear button, still named Settings, on every screen that has the pill. It keeps its place at the top right and still floats. On Latest and Queue the title moves up onto its line, with room kept so that they never overlap. The other screens keep their layout.
- **Place in a list**: every screen shares the page's one scroll, and nothing saves or resets it today. So a list always comes back at its top, as the page is too short for the old offset while a screen loads or shows Now Playing. A screen that is tall at once opens at the last one's offset instead, such as the Queue after the Library. The app shell will do both. Going forward to a screen, or tapping a tab, starts at the top. Going back, or closing Now Playing, returns to the offset the screen was left at.
- Kept in memory only, for the screens still underneath the current one. It is applied once the list has rendered, before it is painted if possible. A list that is now shorter goes as far as it can. If the listener scrolls first, their scroll wins.
- This belongs in this spec because opening show notes becomes the most common tap in a list.

### Boundaries

- Web code only. No Swift, native bridge, backend, schema or dependency change. The shell stays as ADR 2 has it.
- The listening store's interface and the rules of ADR 1 don't change.

## Testing Decisions

- **One seam: the whole app**, rendered with the existing fake iPhone services and driven as a listener would. It is the seam the Queue, Latest and library order tests already use. No new seam, and no tests of drag or scroll modules by themselves.
- A good test acts through names, taps and touches, then checks what shows, what plays through the fake native audio, and what the fake backend saved. It doesn't check class names, component state or internal calls.
- **Rows**: a tap on the title or card opens show notes and plays nothing; the play button plays from the saved place and dequeues; it pauses; each label, including an unknown length; offline; the same on In Progress, a podcast's page and a preview.
- **Queue**: a drag down, up and to each end; one saved change for a drop and none for a drop in place; a cancelled drag; a queue changed by another device mid-drag; swipe open, close and remove; a swipe that neither plays nor opens; the menu's four actions, its disabled ends and its announcement; header totals, with and without an unknown length.
- **Place**: back restores the offset and the filter, a tab starts at the top, and Now Playing returns to it. jsdom has no layout, so stub the offset and check what is asked of the page.
- **Prior art**: the library order tests have touch helpers for holding, dragging and canceling with measured rows. The Queue tests cover two devices, and the background tests cover the app being hidden.
- Existing tests that play an episode by its title, or that use Move up, Move down and Remove as row buttons, change to the new controls. What they check about playback, order and sync must not be weakened. The library's drag tests must pass unchanged.
- **Layout**: check Latest and Queue in WebKit at 390 × 844 and 320 × 568, in both themes, with long titles and the mini player showing.
- **On the owner's iPhone**, once at the end, as `docs/iphone/phone-checks.md` says: scroll starting on a row, drag to both ends, swipe, pull to refresh, back to a place far down Latest, and VoiceOver on one queue row. Only a phone can show how these gestures feel in the app's web view.

## Out of Scope

- **Now Playing.** The owner turned down the suggested changes to it.
- Swiping from the left edge to go back, haptics, and following the iPhone's text size.
- The Downloads, Library and Search screens, except for the gear and where a list returns to. A title on Downloads still plays its episode.
- Swipe actions on Latest, dragging anywhere but the queue and the library, and undoing a removal.
- Clearing the whole queue, sorting it, or showing the episode playing in it.
- Changes to **Sequential playback**, to how the next episode is chosen, or to the lock screen.

## Further Notes

- The largest change of habit is that a title no longer plays. The play button beside it is meant to make up for that.
- The mockups first showed the Queue without a way to play an episode. The mark on the artwork was added for this spec.
- A sensible order of work: the place in a list first, as the new row tap depends on it; then rows and Latest; then the Queue's compact row, menu and total; then its drag and swipe. The gear can go with Latest.
- The scrolling fault was found by reading the code, then reproduced in WebKit in ticket 01, which corrected this text.
