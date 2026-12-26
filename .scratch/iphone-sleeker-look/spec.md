# TinCan iPhone: a sleeker look

Status: ready-for-agent

Vocabulary: see `CONTEXT.md` (**Listener**, **Library**, **Ad-free marker**, **Manual queue**, **Sequential playback**, **Continue listening**, **Listening state**).

## Mockups: what to build to

**[mockups.html](mockups.html) is the visual target.** Open it in a browser. The switch at the top changes the phones between light and dark. The "Proposed" phones are the target, and their styles can be read in the browser's inspector. The "Now" phones use the app's own styles from 2026-12-26.

Before starting a ticket, look at its screens in both themes. After, compare the running app with them side by side.

| Screen | Light | Dark | Section below |
| --- | --- | --- | --- |
| Latest | [light](screens/latest-light.png) | [dark](screens/latest-dark.png) | Episode rows, Latest |
| Episode rows, every state | [light](screens/states-light.png) | [dark](screens/states-dark.png) | Episode rows, Ad-free marker |
| Episode menu, by touch and hold | [light](screens/menu-light.png) | [dark](screens/menu-dark.png) | Episode menu |
| Episode page | [light](screens/episode-light.png) | [dark](screens/episode-dark.png) | Episode menu |
| Queue | [light](screens/queue-light.png) | [dark](screens/queue-dark.png) | Queue, Downloads and Search |
| Library | [light](screens/library-light.png) | [dark](screens/library-dark.png) | Library |
| Podcast page | [light](screens/podcast-light.png) | [dark](screens/podcast-dark.png) | Podcast page |
| Now Playing | [light](screens/playing-light.png) | [dark](screens/playing-dark.png) | Now Playing |

The mockups set layout, spacing, sizes, weights and color roles. **This text decides behavior, and wins where the two differ.** The mockups' shows, covers and Inter typeface are stand-ins: the app keeps the system font. Downloads, Search, In Progress, Audiobooks, Settings and the podcast preview have no mockup, and follow the shared rules below.

## Problem Statement

TinCan works well but looks busy. Every episode sits in a grey box, holding a grey pill, under a row of outlined pills. The same navy or cream fill marks the chosen filter, the chosen tab, Added and Play, so nothing on a screen leads. The same thing also looks different from one screen to the next: an audiobook plays from a ring and an episode from a pill.

Cover art, the most colorful thing I have, is kept small. My Library takes a tall card for each podcast, so I see about four at a time. Now Playing puts its controls in another box.

## Solution

Content sits on the page, not in boxes. Rows are separated by thin lines. Every episode plays from the ring that audiobooks already use. Solid navy or cream is kept for what matters: playing, progress and **Continue listening**. Tabs and filters go quiet.

Cover art brings the color. Library becomes a grid of covers. The podcast page and Now Playing take a soft backdrop from the cover.

Everything I can do today I can still do, and **the Ad-free marker on episodes stays exactly as it is**.

## User Stories

### Ad-free marker

1. As a Listener, I want the Ad-free marker on every screen that shows it today, so that I can still tell which episodes are processed.
2. As a Listener, I want its three wordings kept ("Ad-free", "Ad-free ready" and "Ad-free online"), so that I can still tell a saved copy from one available online.
3. As a Listener, I want the marker to stay in the accent color and bold, on the line it is on now, so that I find it where I am used to looking.
4. As a Listener, I want the marker whole however long the show's name is, so that I never have to guess at a cut-off label.
5. As a Listener using VoiceOver, I want the marker's explanation still read out, so that I know what each wording means.
6. As a Listener whose account has no ad skipping, I want to see no marker, as now, so that nothing is promised to me.

### Episode rows

7. As a Listener, I want episodes on the page without boxes, so that I can scan titles easily.
8. As a Listener, I want one play control for episodes and audiobooks, so that I learn it once.
9. As a Listener, I want the ring to show how far in I am, so that I can see it without reading.
10. As a Listener, I want an episode's length or time left in words under its title, so that I can choose one that fits my time.
11. As a Listener, I want the ring to become Pause while its episode plays, so that I can stop it from the list.
12. As a Listener, I want tapping the rest of a row to open show notes, as now, so that I don't start an episode by accident.
13. As a Listener, I want to see which episodes are new, played, queued and downloaded, so that the cleaner row tells me no less.
14. As a Listener, I want a running or failed download to show in the row, as now, so that I can act on it.
15. As a Listener, I want an episode that can't play offline to say so, so that a dimmed ring is explained.
16. As a Listener, I want the same row on Latest, In Progress, a podcast's page and a preview, so that I don't relearn it.

### Episode menu

17. As a Listener, I want to touch and hold a row to open its menu, so that rows stay clean and the actions stay close.
18. As a Listener, I want the menu to have the same actions in the same order, so that nothing I use is lost.
19. As a Listener, I want a visible menu button on the episode's page, so that I can find the actions without knowing the gesture.
20. As a Listener, I want a scroll that starts on a row never to open the menu, so that I can scroll freely.
21. As a Listener, I want letting go after a hold to do nothing else, so that I don't also open show notes or play.
22. As a Listener using VoiceOver or a keyboard, I want each row's menu button still there, so that I don't need the gesture.

### Latest

23. As a Listener, I want episodes grouped under Today, Yesterday, This week and Earlier, so that I see what is fresh.
24. As a Listener, I want the date left out where the heading already gives it, so that rows are shorter.
25. As a Listener, I want the date kept on older episodes, so that I still know when they came out.
26. As a Listener, I want days to follow my own time zone, so that Today means my today.
27. As a Listener, I want my filter to work within the groups and leave no empty headings, so that the list stays tidy.
28. As a Listener, I want quiet filters that still show which is on, so that the episodes come first.

### Library

29. As a Listener, I want my podcasts as covers, three across, so that I recognize them quickly and see more at once.
30. As a Listener, I want each podcast's name under its cover, so that I can read the ones I don't recognize.
31. As a Listener, I want the count of new episodes on the cover, as now, so that I know what to open.
32. As a Listener, I want my Favorites and categories to open, close, rename and delete as now, so that my arrangement is kept.
33. As a Listener, I want to hold a cover and drag it to any place in its grid or into another category, so that I can still arrange my Library.
34. As a Listener, I want the other covers to make room as I drag, so that I can see where it will land.
35. As a Listener using VoiceOver, I want a cover to give the podcast's name, author and new episodes, so that the missing words are not lost to me.
36. As a Listener, I want audiobooks to stay a list with their rings, so that I keep their authors and time left.

### Podcast page

37. As a Listener, I want the cover larger, over a soft backdrop of its own color, so that each show has its own feel.
38. As a Listener, I want **Continue listening** to be the one solid button, so that it is obvious what to tap.
39. As a Listener, I want that button to name the episode and how much is left, so that I know what I am going back to.
40. As a Listener, I want Clear sequential playback still in the page's menu, so that I can still remove my place.
41. As a Listener, I want Add to be a plus that becomes a check, so that a long list isn't a column of buttons.
42. As a Listener, I want All and Unplayed filters like those on Latest, so that filters work the same everywhere.
43. As a Listener, I want search behind an icon, so that episodes start higher up.
44. As a Listener, I want search to stay open while it has words in it, so that I know why the list is short.
45. As a Listener, I want to follow, favorite, categorize, refresh and unsubscribe as now, so that nothing moves out of reach.

### Now Playing and the mini player

46. As a Listener, I want a larger cover over a backdrop of its own color, so that the screen feels like the show.
47. As a Listener, I want the controls straight on the page, so that they aren't one box among others.
48. As a Listener, I want the progress bar split at the chapters, so that I can see how the episode is built.
49. As a Listener, I want to drag anywhere on that bar, as now, so that I can still move freely through the episode.
50. As a Listener, I want to open the chapter list and step between chapters, as now, so that I lose nothing.
51. As a Listener, I want speed, show notes and queue in one row at the foot, so that they are within reach of my thumb.
52. As a Listener playing in order, I want to see that and the next episode, as now, so that I know what follows.
53. As a Listener, I want text readable over any cover, so that a very light or dark one doesn't hide it.
54. As a Listener, I want a plain page when a cover can't load, so that nothing looks broken.
55. As a Listener, I want a thin progress line on the mini player, so that I can see how far in I am from any screen.

### Everywhere

56. As a Listener, I want one style of tab, of filter and of row on every screen, so that the app feels like one thing.
57. As a Listener, I want the glass tab bar kept, so that the part I chose stays.
58. As a Listener, I want what passes under the bars softened, so that titles don't clash with the tab icons.
59. As a Listener, I want light and dark both finished, so that either looks right.
60. As a Listener on a small iPhone, I want titles to wrap and controls to stay whole, so that nothing is cut off.
61. As a Listener who has asked for less motion or less transparency, I want that respected, so that the app stays comfortable.

## Implementation Decisions

### Shared look

- **Colors don't change.** Keep the theme's page, ink, muted, line, accent, card and fill colors. What changes is where they are used. The launch screen and app icon don't change either.
- **The accent as a solid fill** is only for Play and Pause on Now Playing, **Continue listening**, a dialog's or page's main button, Play from here, the mark on a queued cover, and new-episode counts. As a line, icon or text it is for progress, the ring, links and the Ad-free marker. Nothing else is filled with it.
- **Rows have no card.** This covers episodes, the Queue, Downloads and search results. A thin line separates rows, starting where the text starts, with none above the first row of a group. A touched or held row takes the card color. The Queue's lifted row, and a row swiped aside, need an opaque background of their own.
- **Cards stay** where they group text or settings: Settings sections, show notes, transcripts, notices, alerts, dialogs and sheets.
- **One tab control**: a single track in the card color, with the chosen tab raised. It replaces the outlined pills in Library, on a podcast's page and for the theme in Settings. Roles, names and the sliding motion stay.
- **One filter chip**: no outline, muted text, and the chosen one in the card color with ink text. It covers Latest, a podcast's page, audiobooks, Search's genres and the sections of show notes. The chosen one keeps its pressed state for assistive technology. A row of chips scrolls sideways when it doesn't fit.
- **Type**: the system font. Row titles are 16px at weight 600, and the lines around them 13px. A screen's title is 32px bold. Group headings are 14px in muted text, and Library's section headings 18px.
- **Header buttons** are plain icons without circles, with targets of at least 44 by 44 points. The Settings gear loses its frosted circle, so it scrolls away with the title on every screen that has it, as in Library today. Otherwise it would lie bare over rows. Notices keep clear of it.
- **Put shared values in the theme file and shared pieces in one place**, so that no screen has a copy of a row, ring, tab or chip.

### Ad-free marker: must not change

- **The marker keeps everything it has**: its three wordings, when each shows, its hidden explanation, accent color, 12px size, bold weight and never breaking within itself.
- **It keeps its place.** In episode rows it ends the line above the title, after the show and date that are there. On the Queue, Downloads and the episode's page it stays at the end of the line it is on now. It never moves to the line with the length, into the ring or into the menu.
- **It is never cut off, hidden or dropped.** When the line is too long, it wraps and the marker moves to the next line whole. The show's name must not be shortened with an ellipsis in a way that takes the marker with it.
- **Leave what decides it alone**: preparation status, eligibility, refreshing, expiry and download verification.
- The marker describes processing, and is not a promise that every ad is gone. Don't add an icon, a color or new words to it.

### Episode rows

- **Order, top to bottom**: show (when the list mixes shows) and date, then the marker; the title; then the length or time left, with Played and Queued as words. A download's progress or failure, and "Not available offline", follow on lines of their own.
- **New** is a small accent dot at the start of the top line, with "New" as hidden text.
- **Downloaded** is a check before the length, with "Downloaded" as hidden text, as on audiobook rows.
- **The ring** is the audiobook's ring, shared and not copied. It replaces the pill, and does what the pill did: the same playing, pausing, resuming and removal from the **Manual queue**. It keeps the pill's accessible name, which starts with Play or Pause, then gives the title and the length or time left.
- The arc shows the share heard. It is empty for an episode not started, one that is played, or one with no known length. A played episode can still be played again from its ring, unlike an audiobook.
- With no known length, the line says how far in the episode is, or nothing if it hasn't been started.
- The length in words is hidden from assistive technology, as the ring's name already has it.
- Offline and not downloaded, the ring is disabled and dimmed. The title still opens show notes.
- Played titles stay muted.

### Episode menu

- **Touch and hold** anywhere on a row, other than on its controls, opens that row's menu. It reuses the app's existing long press, with its delay, its cancelling on movement and its swallowing of the click on release. iOS's own text selection and callout must not appear.
- The menu is the existing panel, with the same actions, order and conditions, including Play from here first and Play Original where offered. It closes as it does now.
- **The menu button stays in every row**, with its present name. It is out of sight until it has focus, as an audiobook's download action already is. VoiceOver and the keyboard use it. Focus returns to it as now.
- **The episode's page gains the same menu**, always visible at the end of its top row. It leaves out View show notes, as that is the page. A preview's episodes have no menu, as now.
- The Queue keeps its handle and handle menu. Library's hold still drags.

### Latest

- The title becomes "Latest". The list keeps its accessible name, "Latest episodes".
- **Groups**: Today; Yesterday; This week, for two to six days ago; and Earlier, for anything older or with no date. Days are calendar days in the Listener's time zone. A date in the future counts as Today. Empty groups don't show. The order of episodes doesn't change.
- Rows leave out the date under Today and Yesterday, and keep it under the others.
- Each group is a list with its heading, inside the one list. Group headings come above episode titles in the heading levels.
- Groups are worked out again when the app returns to the foreground, so that they are right after midnight.
- Filters read All, Unplayed, Favorites and Under 30 min. The count and the star go. What they select doesn't change.

### Queue, Downloads and Search

- **Queue**: the row as mocked. The cover with its play mark stays the play button and the handle stays at the right, so this is the one list without a ring. Dragging, swiping to remove and the total don't change.
- **Downloads and Search**: only the card, type, chips and lines change. A Downloads title still plays, its "i" stays, and so do its sizes and buttons.
- In Progress and the podcast preview use the shared episode row.

### Library

- **Grid**: three equal columns at every phone width, covers square, with the name under each on up to two lines. The author isn't shown, but stays in the accessible name with the count of new episodes.
- The number of podcasts stays under the title. Add, the menu and the gear stay at the right.
- **Sections** keep their order, count and open or closed state. The chevron follows the count. A category the Listener made keeps its menu at the right. Favorites loses its star, as its name says it.
- **Dragging** works as it does now, over a grid. The place to drop is worked out from both directions: the cover under the finger, and which half of it. Past the last cover is the end. The gap is one cell. Rows of covers slide to make room, across and between lines. Dropping on a closed or empty section's heading, opening a section by holding over it, scrolling at the edges and settling all stay.
- Extend the shared drag so that it can measure in both directions. Don't write a second one. The Queue's drag must behave as it does now.
- The rim effect of the glass tab bar must go on leaving the podcast list out, as WebKit can blank it.
- Audiobooks and In Progress keep their lists.

### Backdrop from the cover

- **It is a blurred, enlarged copy of the cover itself, behind a wash of the page color.** No color is worked out from the picture. Covers come from publishers' servers, which often don't let a page read their pixels, and this needs no such access. It also needs no backend change. It was tried in the mockups.
- It is decoration: hidden from assistive technology, takes no taps, and fades to the plain page. It never causes sideways scrolling.
- It sits at the top of a podcast's page and scrolls with it. On Now Playing it fills the screen, and follows the picture shown, whether a podcast's, a chapter's or an audiobook's.
- With no picture, or one that fails to load, the page is plain.
- **Text over it must reach a contrast of 4.5 to 1** in both themes, over an all-black and an all-white cover. A wash of 76% passes for ink but not for muted text. So use ink, or ink at 88%, for all text over it, or a denser wash.
- If blurring stutters on the iPhone, blur a small copy and enlarge that.

### Podcast page

- **Top row**: back, favorite, the menu, Settings. The menu is today's "Sequence options", with Clear sequential playback. It shows only when there is a **Sequential playback position**.
- **Header**: a 112px cover, name, author and category, and Show details, which opens the same sheet.
- **Continue listening** is one solid button, with the episode and the time left. If the length isn't known, it gives the timestamp. For a new release it says "New episode". It shows when it does now. A failure to load the order keeps its message and Retry below.
- **Tabs** are Episodes and Recently Added. Under them are All and Unplayed, which replace the switch and do the same on both tabs.
- **Search** is an icon at the right of the filters on Episodes. Tapping it opens the field in the filters' place and puts the cursor in it. Closing it clears the words. It stays open while it has any, including on coming back to the page. Searching the whole feed for older episodes works as now.
- **Add** is a plus, and a check in the accent color once added. It keeps its name and pressed state. It sits just left of the ring.

### Now Playing

- The owner turned down changes to this screen in an earlier spec, and has now asked for these.
- **Top**: only Close. Show notes, or Book details for an audiobook, moves to the foot.
- **Cover** as wide as the text. It still gives up height first on a short screen, so that the controls stay on it.
- **Chapters**: the title opens the list, then the place, such as "3 of 6", then the previous and next buttons. An episode with no chapters has no such line.
- **Seek bar**: one bar in segments, with a gap at each chapter's start. It stays one slider for touch and assistive technology, with its present name and values. The thumb shows only while it is being dragged or has focus, and the target is at least 44 points high. For an audiobook the bar covers the chapter, as now, so it is one segment.
- **The times under it don't change**, including time left in the chapter and an audiobook's progress line.
- **Playback buttons** sit on the page, with Play at 74px. Holding a skip button still sets how far it skips.
- **Foot**: Speed, Show notes and Queue, each with its word. An audiobook has no Queue. Speed keeps two decimals and its mark for Voice Boost and Smart Speed, and opens the same drawer above the row.
- **Playing in order**, Caught up, Next and the error panels keep their words and actions, without the card, between the playback buttons and the foot.

### Bars at the foot

- **The tab bar's glass, lens, icons and size don't change.**
- **The mini player** becomes a rounded, nearly opaque panel, as mocked, in place of the glass capsule. This replaces the second ticket of the liquid glass work. A thin accent line along its bottom shows the share heard. The line is decoration, and is left out when the length isn't known. Its text, including Playing in order, and its buttons don't change.
- **A soft fade** of the page color sits behind the bars and in front of the list. Rows stay faintly visible through the tab bar. The owner's Wellbeing-style change had removed an earlier fade. This one is lighter, and the owner has seen it in the mockups.
- The fade takes no taps, never covers Undo Skip, and doesn't change how far the last row scrolls clear. With reduced transparency it is solid.

### Boundaries

- Web code only. No Swift, native bridge, backend, schema or dependency change, and nothing new is stored. ADR 2 and ADR 3 stand.
- Playback, sync, downloads, ad skipping and the listening store's rules don't change.

## Testing Decisions

- **One seam: the whole app**, rendered with the existing fake iPhone services and driven as a Listener would. The app's client tests already use it. No new seam, and no tests of rows, rings, drags or groups by themselves.
- A good test acts through names, taps and touches. It checks what shows, what plays through the fake native audio and what the fake backend saved. It doesn't check class names, colors or component state.
- **The existing Ad-free tests are the guard for the marker. They must pass unedited in every ticket.** If one fails, fix the change and not the test. Add one test: on each screen that shows the marker, it follows the show or date in the same line and comes with its hidden explanation, including with a very long show name.
- **Rows**: the ring plays from the saved place, dequeues and pauses; its name for each length; each state in the row mockup; offline; the same on In Progress, a podcast's page and a preview.
- **Menu**: a hold opens it, and letting go neither opens nor plays; a moved press doesn't open it; the button is still found by name; each action works from the episode's page.
- **Latest**: groups at the edges of a day, in another time zone, with no date, across midnight, and under each filter.
- **Library**: the existing drag tests' rules, over a grid with measured cells: along a line, to another line, to the end, into another section, into an empty one, and cancelled.
- **Podcast page and Now Playing**: search opening, clearing and staying open; the Unplayed filter on both tabs; the menu only with a saved position; seeking across chapters; the foot for an episode and for an audiobook; a cover that fails to load.
- **Prior art**: the episode row, Ad-free, categories and library order, chapters, sequence, queue drag and audiobook swipe tests. The last shows an action kept out of sight until focused.
- Tests that use the Unplayed switch, the "All (50)" filter, the "Latest episodes" heading, the word Added or a visible author change to the new controls. What they check about playback, order and sync must not be weakened.
- **Look**: compare each screen in WebKit with its mockup, at 390 × 844 and 320 × 568, in both themes, with long titles, all three wordings of the marker and the mini player showing. Check contrast over an all-black and an all-white cover.
- **On the owner's iPhone**, once at the end, as the phone checks document says: hold a row while scrolling and while still, drag a cover between categories, drag the seek bar, scroll a podcast's page with its backdrop, and find the marker on Latest, a podcast's page, the Queue and Downloads. Only a phone shows whether the blur and the gestures feel right.

## Out of Scope

- Any change to the Ad-free marker, to ad detection or to ad skipping.
- New features: a sleep timer, sharing, swipe actions on episodes, a choice between grid and list, or new sort orders.
- New theme colors, a custom typeface, the app icon, the launch screen, the lock screen and the retired web page.
- The tab bar's glass, and the order or number of tabs.
- Following the iPhone's text size, haptics beyond those there now, and a tablet layout.
- Settings, sign-in, show notes and transcripts, except for the shared tabs, chips and gear.

## Further Notes

- **Order of work**: first the shared look, episode rows and ring, with the marker's new test. Then the menu, before any screen loses its visible button. Then Latest's groups, the Queue, Downloads and Search. Then the bars. Then the podcast page, Now Playing and their shared backdrop. Library's grid and its drag can go last or alongside, as they depend only on the shared look.
- The change most likely to be missed is the menu: a hold is harder to find than a button. The button on the episode's page is meant to make up for that. If the owner misses the button in rows, bring it back there before adding any hint or tutorial.
- Each ticket should name the mockups it builds to, from the table at the top.
