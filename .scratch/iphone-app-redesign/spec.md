# TinCan iPhone: redesign of every screen

Status: ready-for-agent

Vocabulary: see `CONTEXT.md` (**Listener**, **TinCan account**, **Library**, **iPhone app**, **Listening state**, **Listening change**, **Manual queue**, **Sequential playback**, **Episode order**, **Play from here**, **Playing in order**, **Continue listening**, **Sequential playback position**, **Clear sequential playback**, **Next**, **Caught up**, **Ad-free marker**, **Play Original**, **Undo Skip**, **Prepared recording**, **Timing map**, **Ad break**, **Voice Boost**, **Smart Speed**, **Chapter**, **Published chapters**, **Embedded chapters**, **Show-notes chapters**, **Transcript**, **Cue**, **Podcast preview**, **Preview episode**, **Playback log**). "In Progress" is the name of the list of unfinished episodes and audiobooks. "Continue listening" is only for Sequential playback.

## Mockups: what to build to

**[mockups.html](mockups.html) is the target.** It is a working prototype in one file. Open it in a browser. Tap, drag rows left, hold or right-click an episode, drag the Queue's handles and pull Now Playing down. The controls beside the phone switch between dark and light, speed up the clock, reset the sample data and jump to a screen.

Each link in the table opens one state directly. Add `-light` to a link for the light theme, as in [mockups.html#queue-light](mockups.html#queue-light). The same states are saved as pictures, for readers that can't run the page. Styles and sizes can be read in the browser's inspector. The phone is drawn at 390 × 844.

Before starting a ticket, try its screens in the prototype and look at them in both themes. After, compare the running app with them side by side. Each ticket should link the states it builds to.

<a href="mockups.html"><img src="overview.png" alt="Latest, a podcast page, an episode's chapters, the Queue, Now Playing and the transcript panel"></a>

| State | Try it | Light | Dark | Section |
| --- | --- | --- | --- | --- |
| Latest | [#latest](mockups.html#latest) | [light](screens/latest-light.png) | [dark](screens/latest-dark.png) | Latest, bars |
| Episode swiped | [#swipe](mockups.html#swipe) | [light](screens/swipe-light.png) | [dark](screens/swipe-dark.png) | Swipe actions |
| Message with Undo | [#undo](mockups.html#undo) | [light](screens/undo-light.png) | [dark](screens/undo-dark.png) | Sheets, messages and Undo |
| Episode menu | [#menu](mockups.html#menu) | [light](screens/menu-light.png) | [dark](screens/menu-dark.png) | Episode menu |
| Menu of a queued, downloaded episode | [#menu-queued](mockups.html#menu-queued) | [light](screens/menu-queued-light.png) | [dark](screens/menu-queued-dark.png) | Episode menu |
| Library | [#library](mockups.html#library) | [light](screens/library-light.png) | [dark](screens/library-dark.png) | Library |
| A category open | [#library-open](mockups.html#library-open) | [light](screens/library-open-light.png) | [dark](screens/library-open-dark.png) | Library |
| Editing categories | [#library-edit](mockups.html#library-edit) | [light](screens/library-edit-light.png) | [dark](screens/library-edit-dark.png) | Library |
| Add to Library | [#library-add](mockups.html#library-add) | [light](screens/library-add-light.png) | [dark](screens/library-add-dark.png) | Library |
| Audiobooks | [#audiobooks](mockups.html#audiobooks) | [light](screens/audiobooks-light.png) | [dark](screens/audiobooks-dark.png) | Library |
| Search | [#search](mockups.html#search) | [light](screens/search-light.png) | [dark](screens/search-dark.png) | Search |
| Search results | [#search-results](mockups.html#search-results) | [light](screens/search-results-light.png) | [dark](screens/search-results-dark.png) | Search |
| A pasted feed URL | [#search-feed](mockups.html#search-feed) | [light](screens/search-feed-light.png) | [dark](screens/search-feed-dark.png) | Search |
| A genre’s chart | [#genre](mockups.html#genre) | [light](screens/genre-light.png) | [dark](screens/genre-dark.png) | Search |
| Podcast preview | [#preview](mockups.html#preview) | [light](screens/preview-light.png) | [dark](screens/preview-dark.png) | Search |
| Podcast page | [#podcast](mockups.html#podcast) | [light](screens/podcast-light.png) | [dark](screens/podcast-dark.png) | Podcast page, navigation |
| Play latest, Unplayed on | [#podcast-latest](mockups.html#podcast-latest) | [light](screens/podcast-latest-light.png) | [dark](screens/podcast-latest-dark.png) | Podcast page |
| Searching episodes | [#podcast-search](mockups.html#podcast-search) | [light](screens/podcast-search-light.png) | [dark](screens/podcast-search-dark.png) | Podcast page |
| Podcast menu | [#podcast-menu](mockups.html#podcast-menu) | [light](screens/podcast-menu-light.png) | [dark](screens/podcast-menu-dark.png) | Podcast page |
| Episode page | [#episode](mockups.html#episode) | [light](screens/episode-light.png) | [dark](screens/episode-dark.png) | Episode page |
| Episode chapters | [#episode-chapters](mockups.html#episode-chapters) | [light](screens/episode-chapters-light.png) | [dark](screens/episode-chapters-dark.png) | Episode page |
| Episode transcript | [#episode-transcript](mockups.html#episode-transcript) | [light](screens/episode-transcript-light.png) | [dark](screens/episode-transcript-dark.png) | Episode page |
| Queue | [#queue](mockups.html#queue) | [light](screens/queue-light.png) | [dark](screens/queue-dark.png) | Queue |
| Queued episode swiped | [#queue-swipe](mockups.html#queue-swipe) | [light](screens/queue-swipe-light.png) | [dark](screens/queue-swipe-dark.png) | Queue |
| Empty queue | [#queue-empty](mockups.html#queue-empty) | [light](screens/queue-empty-light.png) | [dark](screens/queue-empty-dark.png) | Queue |
| Downloads | [#downloads](mockups.html#downloads) | [light](screens/downloads-light.png) | [dark](screens/downloads-dark.png) | Downloads |
| Download swiped | [#downloads-swipe](mockups.html#downloads-swipe) | [light](screens/downloads-swipe-light.png) | [dark](screens/downloads-swipe-dark.png) | Downloads |
| Selecting downloads | [#downloads-select](mockups.html#downloads-select) | [light](screens/downloads-select-light.png) | [dark](screens/downloads-select-dark.png) | Downloads |
| Now Playing | [#playing](mockups.html#playing) | [light](screens/playing-light.png) | [dark](screens/playing-dark.png) | Now Playing |
| Paused | [#playing-paused](mockups.html#playing-paused) | [light](screens/playing-paused-light.png) | [dark](screens/playing-paused-dark.png) | Now Playing |
| Playing in order | [#playing-order](mockups.html#playing-order) | [light](screens/playing-order-light.png) | [dark](screens/playing-order-dark.png) | Now Playing |
| Menu in Now Playing | [#playing-menu](mockups.html#playing-menu) | [light](screens/playing-menu-light.png) | [dark](screens/playing-menu-dark.png) | Episode menu |
| Audiobook playing | [#book](mockups.html#book) | [light](screens/book-light.png) | [dark](screens/book-dark.png) | Now Playing |
| Transcript panel | [#panel-transcript](mockups.html#panel-transcript) | [light](screens/panel-transcript-light.png) | [dark](screens/panel-transcript-dark.png) | Panels |
| Chapters panel | [#panel-chapters](mockups.html#panel-chapters) | [light](screens/panel-chapters-light.png) | [dark](screens/panel-chapters-dark.png) | Panels |
| Notes panel | [#panel-notes](mockups.html#panel-notes) | [light](screens/panel-notes-light.png) | [dark](screens/panel-notes-dark.png) | Panels |
| Queue panel | [#panel-queue](mockups.html#panel-queue) | [light](screens/panel-queue-light.png) | [dark](screens/panel-queue-dark.png) | Panels |
| Queue panel in order | [#panel-order](mockups.html#panel-order) | [light](screens/panel-order-light.png) | [dark](screens/panel-order-dark.png) | Panels |
| Book details panel | [#book-details](mockups.html#book-details) | [light](screens/book-details-light.png) | [dark](screens/book-details-dark.png) | Panels |
| Speed | [#speed](mockups.html#speed) | [light](screens/speed-light.png) | [dark](screens/speed-dark.png) | Speed, sound and skips |
| Skip lengths | [#skips](mockups.html#skips) | [light](screens/skips-light.png) | [dark](screens/skips-dark.png) | Speed, sound and skips |
| Sleep timer | [#sleep](mockups.html#sleep) | [light](screens/sleep-light.png) | [dark](screens/sleep-dark.png) | Sleep timer |
| Settings | [#settings](mockups.html#settings) | [light](screens/settings-light.png) | [dark](screens/settings-dark.png) | Settings |
| Account | [#account](mockups.html#account) | [light](screens/account-light.png) | [dark](screens/account-dark.png) | Settings |

These states have a link but no picture: [add by feed URL](mockups.html#library-feed), [all top shows](mockups.html#search-all), [choose a category](mockups.html#podcast-category), [a confirmation](mockups.html#confirm), [an episode's links](mockups.html#episode-links), [In Progress in Library](mockups.html#in-progress), [the Queue's menu](mockups.html#queue-menu), [no downloads](mockups.html#downloads-empty), [searching the transcript panel](mockups.html#panel-search), [appearance](mockups.html#appearance) and [Audiobookshelf](mockups.html#audiobookshelf).

### How to read them

- The mockups set layout, spacing, sizes, weights, color roles, motion and the feel of each gesture. **This text decides behavior, and wins where the two differ.**
- The shows, covers, books, transcripts and notes are stand-ins. The app keeps the system font, its own formats for lengths, dates and sizes, and its own wording for errors, empty lists and confirmations unless this text gives new wording.
- The prototype leaves out loading, failures, offline use, lost and interrupted downloads, older episodes, notices and Undo Skip. All of these stay, dressed in the new look.
- Don't copy the prototype's code. Build with the app's own components, stores and gestures.
- [Where the app differs from the prototype](#where-the-app-differs-from-the-prototype) lists the known differences in one place.

## Problem Statement

The last redesign made Latest, Library, the podcast page and Now Playing cleaner. Downloads, Search and Settings were left behind, so the app now feels like two apps. On Downloads a tap on a title starts audio, where everywhere else it opens the episode. Search is a column of solid Subscribe buttons and a strip of genre chips. Settings is a stack of cards with mixed buttons, and the settings I change most, speed and skips, aren't in it.

Getting around takes detours. TinCan opens on Latest, but what I was in the middle of is two taps away in Library. Tapping a cover on Latest and then Back drops me in Library. To read show notes or check my queue while listening, I have to leave Now Playing. The transcript is only on the episode's page and doesn't follow what I hear.

Everyday actions are hidden. Queueing an episode or marking it played takes a hold and a menu, even on the episode's own page, where the button always says Play. A podcast's category, refresh and Unsubscribe sit behind "Show details". Closed categories in Library don't show what is in them or whether anything is new.

The Queue tells me the full length of its episodes and ignores my speed and what I've already heard. I can't download the whole queue or clear it. Clearing space means deleting downloads one at a time. There is no sleep timer.

## Solution

Every screen follows one design, and the things I do most are one gesture away.

- **Latest** opens with what I was listening to. A left swipe on any episode uncovers Queue and Played, and a mistake can be undone.
- **Back** always returns to where I came from, and a swipe from the left edge does the same.
- **Menus, choices and confirmations** come up in sheets from the bottom of the screen.
- **Library** shows the covers and new episodes inside each category. One button gathers every way to add something.
- **Search** has ranked top shows, a tile for each genre, results from my own Library and a field that takes a feed URL.
- **A podcast's page** puts tabs, filter and search on one line and its options in one menu.
- **An episode's page** shows where I am in it, offers queueing, downloading and marking played, and lists its chapters before I play.
- **The Queue** plans my time at my speed, downloads or clears everything, and suggests episodes from my Favorites.
- **Downloads** behaves like every other list, shows where the space went and clears many files at once.
- **Now Playing** shows what is next and when this ends. Chapters, notes, a follow-along transcript and the queue open inside it. Speed, sound and skips share one sheet. A sleep timer stops playback even with the phone locked.
- **Settings** is grouped, holds the playback settings and moves account actions one level down.

Everything I can do today I can still do. The **Ad-free marker** stays as it is.

## User Stories

### Getting around

1. As a Listener, I want Back to return to the screen I came from, so that opening a cover doesn't lose my place.
2. As a Listener, I want Back to name that screen, so that I know where it leads.
3. As a Listener, I want the tab I started from to stay selected while I look deeper, so that I know where I am.
4. As a Listener, I want going back from a page opened in Now Playing to reopen Now Playing, so that I return to what I was doing.
5. As a Listener, I want to swipe from the left edge to go back, so that I can navigate with one thumb.
6. As a Listener, I want each list to keep its scroll position, tab and search when I come back, so that I carry on where I was.
7. As a Listener, I want the Settings gear on the five main screens only, so that detail pages have room for their own actions.
8. As a Listener, I want Back on Settings to return to the screen I opened it from, so that changing a setting is a short trip.
9. As a Listener, I want the app to reopen where I was after iOS closed it in the background, with Back still working, so that nothing changes about that.

### Shared pieces

10. As a Listener, I want menus, choices and confirmations in sheets at the bottom, so that they are within reach of my thumb.
11. As a Listener, I want to pull a sheet down or tap outside it to close it, so that leaving it is easy.
12. As a Listener, I want a short message after an action whose result I can't see, so that I know it worked.
13. As a Listener, I want Undo after marking an episode played or taking one off the queue, so that a slip costs nothing.
14. As a Listener, I want placeholder rows while a list loads, so that the screen doesn't jump when it arrives.
15. As a Listener, I want an empty screen to offer a way onward, so that I'm not left at a dead end.
16. As a Listener, I want one style of tab, filter, row, group and sheet everywhere, so that the app feels like one thing.
17. As a Listener, I want light and dark both finished, so that either looks right.
18. As a Listener on a small iPhone, I want titles to wrap and controls to stay whole, so that nothing is cut off.
19. As a Listener who has asked for less motion or less transparency, I want that respected, so that the app stays comfortable.
20. As a Listener using VoiceOver or a keyboard, I want every gesture to have a control that does the same, so that I don't need the gesture.

### Ad-free marker

21. As a Listener, I want the Ad-free marker wherever it is today, with the same wording, look and place, so that I can still tell which episodes are processed.
22. As a Listener, I want the marker on the new places that list episodes, so that those tell me as much as the old ones.
23. As a Listener, I want the marker whole however long the show's name is, so that I never guess at a cut-off label.
24. As a Listener whose account has no ad skipping, I want no marker and no ad actions, as now, so that nothing is promised to me.

### Swipe actions and the episode menu

25. As a Listener, I want to swipe an episode left to uncover Queue and Played, so that I can sort through episodes quickly.
26. As a Listener, I want those actions to need a second tap, so that a stray swipe changes nothing.
27. As a Listener, I want a queued episode to offer Unqueue and a played one Unplayed, so that the same swipe reverses them.
28. As a Listener, I want scrolling, holding and swiping on a row never to set each other off, so that each gesture does one thing.
29. As a Listener, I want touch and hold to open the episode's menu as a sheet that names the episode, so that I know which one I'm acting on.
30. As a Listener, I want Play next, Add to queue and Download first, so that the everyday actions are easiest to hit.
31. As a Listener, I want to take a queued episode off the queue, or move it to the top, from its menu, so that I don't have to visit the Queue.
32. As a Listener, I want to cancel or delete a download from the menu, so that I can manage it where I am.
33. As a Listener, I want Play from here, Remove ads and Play Original to say what they do, so that I choose with confidence.
34. As a Listener, I want "Go to" the podcast in the menu, so that I can find the way there without knowing about the cover.

### Latest

35. As a Listener, I want today's date and the number of new episodes under the title, so that I see at a glance what is fresh.
36. As a Listener, I want what I was listening to at the top of Latest, so that I can carry on as soon as TinCan opens.
37. As a Listener, I want episodes and audiobooks together there, the most recent first, so that I look in one place.
38. As a Listener, I want each card to show how much is left and to resume from its play button, so that I can choose and start in one tap.
39. As a Listener, I want the rest of a card to open it, so that I don't start audio by accident.
40. As a Listener, I want See all to open In Progress in Library, so that I can reach the full list.
41. As a Listener with nothing in progress, I want Latest to start with its filters, so that no space is wasted.
42. As a Listener, I want a filter that matches nothing to offer Show all, so that I can get back quickly.

### Bars at the foot

43. As a Listener, I want to skip forward from the mini player, so that I can pass over something without opening Now Playing.
44. As a Listener, I want the mini player to show time left, so that I know it from any screen.
45. As a Listener, I want a dot on the Downloads tab while a download runs, so that I know it is under way.
46. As a Listener, I want the glass tab bar and its five tabs kept, so that the part I chose stays.

### Library

47. As a Listener, I want my Favorites always in view at the top, so that my main shows are one tap away.
48. As a Listener, I want a closed category to show its first covers, so that I recognize it without opening it.
49. As a Listener, I want each category to say how many new episodes are inside, so that I know which to open.
50. As a Listener, I want a category to open in place, as now, so that I stay in Library.
51. As a Listener, I want to hold and drag covers as I do now, so that I keep my arrangement.
52. As a Listener, I want one Add button for finding a podcast, adding a feed URL, importing an OPML file and making a category, so that adding anything starts in one place.
53. As a Listener, I want an Edit mode to rename and delete categories, so that each row doesn't need its own menu.
54. As a Listener, I want the In Progress tab to show how many things are in it, so that I know before opening it.
55. As a Listener, I want audiobooks to stay a list with their filters, rings and swipe, so that I keep what works.

### Search

56. As a Listener, I want to search from the keyboard's search key, so that the field needs no extra button.
57. As a Listener, I want to clear the field in one tap and get browsing back, so that starting over is quick.
58. As a Listener, I want matching podcasts from my Library as I type, so that Search also finds what I already have.
59. As a Listener, I want matching episodes from those near at hand, so that I can find one without remembering its show.
60. As a Listener, I want results from my Library even offline, so that Search is still useful without a connection.
61. As a Listener, I want to paste a feed URL into the same field, so that I can add a feed from where I look for shows.
62. As a Listener with a private feed, I want its URL never sent to the public directory, so that its access token stays private.
63. As a Listener, I want the top shows ranked, with See all for the whole chart, so that I can browse the best few or all of them.
64. As a Listener, I want a quiet + in place of each Subscribe button, so that the covers and names lead.
65. As a Listener, I want a tile for every genre, so that I can see them all and pick one.
66. As a Listener, I want a genre's chart on its own page, so that Back returns to browsing.
67. As a Listener, I want a podcast preview to have the same backdrop and layout as my own podcasts, so that it feels like the same app.

### Podcast page

68. As a Listener, I want the description on the page, shortened until I ask for more, so that I can read it without opening a sheet.
69. As a Listener, I want the category under the author as a button, so that I can see and change it in one tap.
70. As a Listener, I want Continue listening to show how far in I am, so that I can see it without reading.
71. As a Listener on a podcast with no Sequential playback position, I want one button to play or resume its newest episode, so that I can start at once.
72. As a Listener, I want tabs, the Unplayed filter and search on one line, so that episodes start higher up.
73. As a Listener, I want the Unplayed filter to say so while it is on, so that I know why the list is short.
74. As a Listener, I want a bookmark for adding to Recently Added, so that it doesn't look like the downloaded mark.
75. As a Listener, I want the episode holding my Sequential playback position marked in the list, so that I can find my place.
76. As a Listener, I want one menu, always there, for category, refresh, marking all played, sequential playback and Unsubscribe, so that I know where options live.
77. As a Listener, I want to see when the feed was last refreshed and whether that failed, so that moving refresh loses nothing.
78. As a Listener, I want to mark all of a podcast's episodes played, so that I can clear a backlog.
79. As a Listener, I want to start a podcast in order from its first episode, so that I can begin a series without hunting for it.

### Episode page

80. As a Listener, I want the page to take its color from the cover, so that it belongs to the show.
81. As a Listener, I want the podcast's name to open its page, so that I can get there from any episode.
82. As a Listener, I want the main button to say Play, Resume, Pause or Play again, with the time left, so that I know what it will do.
83. As a Listener, I want Play next, Download and Mark played on the page, so that I don't open a menu for them.
84. As a Listener, I want a Chapters tab before I press play, so that I can see what an episode covers.
85. As a Listener, I want to tap a chapter to play from there, so that I can go straight to the part I want.
86. As a Listener, I want the chapter I'm in marked, with what is left of it, so that I can place myself.
87. As a Listener, I want show notes on the page at a comfortable reading size, so that long notes are easy to read.
88. As a Listener, I want timestamps in notes to look like play buttons, so that I know they start audio.
89. As a Listener, I want one tap to jump to where I am in the transcript, so that I don't scroll to find my place.
90. As a Listener, I want the links from the notes in a tidy list, so that I can find one quickly.

### Queue

91. As a Listener, I want the total to count only what is left of each episode, at my speed, so that it tells me how long I'll really listen.
92. As a Listener, I want to see when the whole queue will finish, so that I can plan around it.
93. As a Listener, I want each episode to say when it will start, so that I know what I'll hear when.
94. As a Listener, I want a bar showing each episode's share, so that I see the shape of my queue.
95. As a Listener, I want what is playing at the top of the Queue in place of the mini player, so that it isn't shown twice.
96. As a Listener playing in order, I want the Queue to say that it is waiting, so that I know it is safe.
97. As a Listener, I want to download everything in the queue that isn't downloaded, so that I'm ready to go offline in one tap.
98. As a Listener, I want to clear the whole queue after confirming, so that I can start over.
99. As a Listener, I want to move an episode to the top in one action, so that I don't drag it past many others.
100. As a Listener, I want dragging, swiping and the handle's menu to work as now, so that I lose nothing.
101. As a Listener, I want a few suggestions from my Favorites under the queue, so that I can fill it from here.

### Downloads

102. As a Listener, I want tapping a downloaded episode to open it and only its ring to play, so that Downloads works like every other list.
103. As a Listener, I want to see how much space episodes, audiobooks and played episodes each take, so that I know where it went.
104. As a Listener, I want to clear all played episodes' downloads in one action, so that I free space quickly.
105. As a Listener, I want to select several downloads and delete them together, seeing the space that frees, so that tidying up is quick.
106. As a Listener, I want Delete behind a left swipe, so that rows aren't crowded with buttons.
107. As a Listener, I want a running download to show how much has arrived and to cancel from its ring, so that I can follow and stop it.
108. As a Listener, I want interrupted, failed and lost downloads to keep their messages and actions, so that I can still fix them.
109. As a Listener, I want each download's length or time left beside its size, so that I can choose what to play offline.

### Now Playing

110. As a Listener, I want more of the cover's color behind Now Playing, so that the screen feels like the show.
111. As a Listener, I want text readable over any cover, so that a very light or dark one doesn't hide it.
112. As a Listener, I want to pull Now Playing down to close it, so that I can leave it with one thumb.
113. As a Listener, I want the episode's menu in Now Playing, so that I can act on what I'm hearing.
114. As a Listener, I want the podcast's name to open its page, as the cover does, so that there is a second way there.
115. As a Listener, I want the cover to shrink a little while paused, so that I can see the state at a glance.
116. As a Listener, I want the chapter and its previous and next buttons in one bar, so that they read as one control.
117. As a Listener, I want time remaining and the clock time this will end at my speed, so that I can plan.
118. As a Listener, I want to see the next episode in my queue and skip to it, so that I know what follows and can move on.
119. As a Listener playing in order, I want Playing in order, Caught up and Next kept, so that I still know what follows.
120. As a Listener, I want to choose an audio output as now, so that I can switch to my headphones or speaker.
121. As a Listener, I want playback errors and their actions kept, so that I can still recover.

### Panels inside Now Playing

122. As a Listener, I want chapters, notes, transcript and queue to open inside Now Playing, so that I stay with what I'm hearing.
123. As a Listener, I want the seek bar and playback buttons to stay in view, so that I can control playback while I read.
124. As a Listener, I want to switch between panels in one tap, so that I can look at several things.
125. As a Listener, I want only the panels this episode has, so that I'm never offered an empty one.
126. As a Listener, I want the transcript to mark the cue being spoken and scroll with it, so that I can read along.
127. As a Listener, I want to scroll the transcript myself without being pulled back, so that I can read ahead.
128. As a Listener, I want one tap to return to the cue being spoken, so that following resumes when I'm ready.
129. As a Listener, I want to tap a cue to jump there, so that I can replay something I missed.
130. As a Listener, I want to search the transcript in Now Playing, so that I can find a passage and go to it.
131. As a Listener, I want a transcript without times to still be readable, so that I get whatever the feed gives.
132. As a Listener, I want to choose a chapter from the panel, so that I can move around the episode.
133. As a Listener, I want to read notes, follow their links and use their timestamps in the panel, so that I don't leave the player.
134. As a Listener, I want to play or remove a queued episode from the panel, so that small changes are quick.
135. As a Listener, I want Edit queue to open the full Queue, so that I can reorder when I need to.
136. As a Listener playing in order, I want the panel to list what follows in the Episode order, so that I see what will really play.
137. As a Listener, I want an open panel to carry over when the next episode starts, so that I'm not thrown out of it.
138. As a Listener of an audiobook, I want its chapters and details in the same panels, so that books work like episodes.

### Speed, sound and skips

139. As a Listener, I want presets for common speeds, so that I can change speed in one tap.
140. As a Listener, I want − and + for fine steps, so that I can still set an exact speed.
141. As a Listener, I want to see how much time a speed saves on this episode, so that I can judge it.
142. As a Listener, I want the speed controls over the player, so that the cover doesn't shrink when they open.
143. As a Listener, I want Voice Boost and Smart Speed beside the speed, so that sound settings stay together.
144. As a Listener, I want skip lengths in the same sheet, so that I can find them without knowing to hold a button.
145. As a Listener, I want holding a skip button to keep working, so that my habit still works.

### Sleep timer

146. As a Listener, I want playback to stop after a chosen number of minutes, so that I can fall asleep listening.
147. As a Listener, I want playback to stop at the end of this chapter, so that I finish the part I'm in.
148. As a Listener, I want playback to stop at the end of this episode or book, so that the next one doesn't start.
149. As a Listener, I want the timer to work with the phone locked, so that I can put it down.
150. As a Listener, I want to see the time left on the timer, so that I know it is set.
151. As a Listener, I want to change the timer or turn it off, so that I can keep listening.
152. As a Listener, I want my place saved and my queue kept when the timer stops, so that I carry on tomorrow.

### Settings

153. As a Listener, I want settings in short, grouped rows, so that I can find one quickly.
154. As a Listener, I want speed, skips, Voice Boost and Smart Speed in Settings, so that I can set them with nothing playing.
155. As a Listener, I want a change in Settings and in Now Playing to be the same setting, so that they always agree.
156. As a Listener, I want Automatically skip ads kept with its explanation, so that I know what it does.
157. As a Listener, I want Appearance to show the current choice and open the options, so that it takes one row.
158. As a Listener, I want Audiobookshelf to show whether it is connected and open its controls, so that it takes one row.
159. As a Listener, I want to import an OPML file from Settings too, so that I find it where I'd look.
160. As a Listener, I want Copy playback log in one row, so that I can still report a fault.
161. As a Listener, I want my account at the top, opening a page for my password and signing out, so that rare actions are out of the way.
162. As a Listener, I want to confirm before signing out and be told what it removes, so that I don't lose my downloads by accident.

## Implementation Decisions

### Shared look

Mockups: [Latest](mockups.html#latest) ([dark](screens/latest-dark.png), [light](screens/latest-light.png)), [Settings](mockups.html#settings) ([dark](screens/settings-dark.png), [light](screens/settings-light.png)), [confirmation](mockups.html#confirm).

- **Colors.** Keep the app's navy and cream theme and map the prototype's roles onto it: page, ink, muted, line, card, fill, accent and the color on the accent. Don't adopt the prototype's slightly different values. The warm color is the existing favorite-star color. Destructive red is the existing remove color, with a readable red for text in each theme.
- Add two chart colors to the theme, a blue and a grey, for the Queue's bar and the storage bar. The genre tiles have fixed colors of their own. Nothing else gets a new color.
- **Solid accent** may now also fill the ring of what is playing, the play button on an In Progress card, the leading swipe action, the main button of the podcast and episode pages, and the chosen preset or panel tab.
- **Tabs within a screen** (Library, a podcast's page, an episode's sections) become underlined text tabs. Their roles, names and keyboard behavior stay. The panels inside Now Playing keep a segmented track.
- **Filter chips** get a filled background, and the chosen one is filled with ink. A row of chips scrolls sideways when it doesn't fit.
- **Header buttons** sit in a soft circle, translucent over a backdrop. Back is a pill with the destination's name, shortened with an ellipsis when long. Every target stays at least 44 by 44 points.
- **Cards** group summaries: In Progress cards, the Queue's current episode and the storage summary. **Grouped rows** hold settings, menu actions and links. Lists of episodes, books and results stay on the page with thin dividers.
- **Episode rows** keep their content and order. The new-episode dot takes the warm color. The downloaded mark becomes a small download icon and Queued gains a small queue icon. Both keep their words for assistive technology. The ring of the episode playing is filled.
- **Loading.** Lists show a few placeholder rows in the shape of what is coming. The present loading words stay for assistive technology, and returning to a place in a list must still wait for loading to end.
- **Empty screens** keep their words and may add one button: Latest with no episodes and Library with no podcasts offer "Find a podcast", an empty Latest filter offers "Show all", empty In Progress offers "Browse Latest", and empty Downloads offers "Go to Latest".
- Put shared values in the theme and each shared piece in one place. Respect reduced motion and reduced transparency as the app does now.

### Ad-free marker: must not change

- The marker keeps its wordings, conditions, hidden explanation, accent color, size and weight, and never breaks within itself. Leave what decides it alone.
- **It ends the same line, after the same words, on every screen that has it.** On the Queue that line keeps the episode's full length. On Downloads it keeps the show's name alone. In episode rows the line stays above the title. On the episode's page it stays one line of show, date, length and marker, even though the prototype splits the show off.
- New places that list episodes (In Progress cards, search results, suggestions and the queue panel) show it at the end of their line of show and details, by the same rules.
- Nothing is added after it. The Sequential playback mark goes before it.
- Keep the accessible names of the lists that hold it, and of the In Progress tab.
- It is never cut off. A long line wraps and the marker moves down whole.

### Sheets, messages and Undo

Mockups: [Episode menu](mockups.html#menu) ([dark](screens/menu-dark.png), [light](screens/menu-light.png)), [confirmation](mockups.html#confirm), [Message with Undo](mockups.html#undo) ([dark](screens/undo-dark.png), [light](screens/undo-light.png)).

- **One shared bottom sheet** replaces the pop-up menus and the centered dialogs for episode actions, queue actions, podcast options, categories, adding a feed, speed, skips, sleep, appearance and Audiobookshelf. Existing confirmations take the same look and keep their words and button order.
- A sheet is modal. It has a title or names its subject, keeps focus inside, and returns focus to what opened it. Close, Escape, a tap outside and pulling down all close it, except while a confirmed action is being sent. A sheet taller than the screen scrolls, and then pulls down only from its top.
- Choosing an action closes the sheet. The release that ends a long press must not choose the action that appears under the finger.
- **Messages** appear briefly above the bars, or clear of the controls in Now Playing, one at a time. They are announced politely. They confirm queueing, adding to Recently Added, starting a download, favoriting, subscribing, setting the sleep timer and copying the playback log. Failures stay where they are shown today.
- A message never covers **Undo Skip**, which keeps its own place and behavior.
- **Undo** is offered for about five seconds after Mark played, Mark unplayed, Mark all played, removing from the queue and Clear queue. It writes a new **Listening change** that puts back only the fields that action changed, so ADR 1 holds. An episode that has changed again since, here or elsewhere, or has started playing, is left alone. Episodes return to their former places in the queue.
- Undo lives in memory and ends when the app is hidden or the Listener signs out. It waits while it has focus. If the action came from a keyboard or assistive technology, it stays until dismissed or replaced, as the page can't tell whether VoiceOver is on.
- Deleting a download or a category can't be undone. A single download deleted by swipe goes at once, as today. Deleting from a menu or the episode page, deleting several, and deleting a category ask first.

### Navigation

Mockups: [Podcast page](mockups.html#podcast) ([dark](screens/podcast-dark.png), [light](screens/podcast-light.png)), [Settings](mockups.html#settings) ([dark](screens/settings-dark.png), [light](screens/settings-light.png)).

- **Replace the fixed parent of each screen with a history of the screens opened.** The first entry is a tab's screen. Opening a podcast, preview, episode, chart, Settings or the account page adds an entry. Back removes it.
- The selected tab is the one at the root. Choosing any tab starts a new history at that tab. Choosing the current tab at its root scrolls to the top, as now.
- Back names its destination: the tab, "In Progress" when that Library view is underneath, a podcast's or preview's title, "Episode", a genre, "Top shows", "Settings" or "Now Playing".
- A screen opened from Now Playing remembers that. Back reopens Now Playing over the screen beneath, if something is still loaded.
- Opening the screen directly underneath goes back to it. Opening the podcast already on top scrolls to its top. Keep at most ten entries, dropping the oldest above the root.
- Each podcast entry keeps its own tab, search and Unplayed filter while it is in the history. Scroll positions are restored as now.
- Subscribing from a preview replaces the preview's entry. After unsubscribing, drop every entry about that podcast and show the nearest one left.
- The history is saved and restored with the rest of the view. A view saved by the previous version still opens. Previews are never saved, as now: a history holding one is restored as Search.
- **Edge swipe.** A rightward drag that starts within about 20 points of the left edge goes back on any screen with a Back button. The screen follows the finger and settles back if let go early. It shares the existing gesture ownership, so it never also swipes a row, drags, refreshes or opens a menu. It is off while a sheet is open and in Now Playing.
- The **Settings gear** shows on the five tab screens only.

### Swipe actions

Mockups: [Episode swiped](mockups.html#swipe) ([dark](screens/swipe-dark.png), [light](screens/swipe-light.png)), [Queued episode swiped](mockups.html#queue-swipe) ([dark](screens/queue-swipe-dark.png), [light](screens/queue-swipe-light.png)), [Download swiped](mockups.html#downloads-swipe) ([dark](screens/downloads-swipe-dark.png), [light](screens/downloads-swipe-light.png)).

- Extend the existing row swipe to uncover one or two actions. Don't write a second one. Its rules stay: left only, a second tap acts, one row open at a time, and a touch elsewhere only closes it.
- On Latest, In Progress, a podcast's page and search results, an episode uncovers **Queue** (Add to queue) or **Unqueue**, then **Played** or **Unplayed**. These do exactly what the menu's actions do.
- Older episodes not yet kept and preview episodes have no swipe. Audiobook rows keep theirs.
- Every swipe action is also in the row's menu or is a button reachable by VoiceOver and keyboard.
- A hold and a swipe on the same row exclude each other. Rows on a backdrop need no opaque fill until they move.

### Episode menu

Mockups: [Episode menu](mockups.html#menu) ([dark](screens/menu-dark.png), [light](screens/menu-light.png)), [Menu of a queued, downloaded episode](mockups.html#menu-queued) ([dark](screens/menu-queued-dark.png), [light](screens/menu-queued-light.png)), [Menu in Now Playing](mockups.html#playing-menu) ([dark](screens/playing-menu-dark.png), [light](screens/playing-menu-light.png)).

- Opened by touch and hold, by the hidden menu button in each row, and by the visible button on the episode page and in Now Playing.
- **Head**: cover, title, show and length or time left, and Close.
- **Tiles**, up to three:
  - Not queued: Play next, Add to queue. Queued: Queued (removes it) and Move to top (left out when already first).
  - Then the download tile: Download, Cancel download, Delete download, or the present Resume download, Try again or Download again.
  - For the loaded episode, the queue tiles give way to Add (to Recently Added) and, in Now Playing, Episode, which opens its page.
- **First group**: Mark played or Mark unplayed; **Play from here**, explained as "Then every later episode in order"; Go to the podcast, left out on that podcast's page and wherever the cover can't open it.
- **Second group**: Remove ads or Retry ad removal ("Prepares an ad-free copy") and **Play Original** ("Publisher's stream, from the start"). An empty group is left out.
- Existing actions keep their conditions and accessible names. This moves Play from here below the queue actions and drops its filled style.
- "View show notes" goes from rows, whose titles open the episode.
- Mark played on the loaded episode does what it does today from the episode page.

### Latest

Mockups: [Latest](mockups.html#latest) ([dark](screens/latest-dark.png), [light](screens/latest-light.png)), [Episode swiped](mockups.html#swipe) ([dark](screens/swipe-dark.png), [light](screens/swipe-light.png)).

- Under the title: the weekday and date in the Listener's locale, then "N new episodes" when any in the list are new. With none, the date stands alone.
- **In Progress shelf** between the title and the filters: up to ten unfinished episodes and audiobooks in one sideways row, most recently listened to first. It uses the same sources and rules as Library's In Progress.
- The item loaded in the player is left out, as the mini player already shows it. The shelf is absent when empty, loading or failed. Library's In Progress still reports failures.
- A card shows cover, show or author, the marker, the title on up to two lines, and a play control with a bar and the time left. With no known length it says how far in and has no bar.
- Only the play control plays, and it has the ring's accessible name and offline behavior. The rest of the card opens the episode, or opens the book paused. Holding an episode card opens its menu.
- See all opens Library on In Progress. The filters don't affect the shelf.
- The shelf must not push the list down after the Listener has started scrolling. Show it with the list, or hold its space while it loads if it had items last time. Remember that one fact in the saved view.
- Filters, day groups and order don't change.

### Bars at the foot

Mockup: [Latest](mockups.html#latest) ([dark](screens/latest-dark.png), [light](screens/latest-light.png)).

- **The tab bar's glass, rim, lens, icons, size and order don't change.** Clear glass was chosen deliberately, so the prototype's blur is not adopted.
- A small dot marks the Downloads tab while any episode or book is downloading and that tab isn't selected. Its accessible name says so.
- The **mini player** gains a skip-forward button after Play, using the chosen length. It is left out when playback has failed.
- Its second line becomes the show and the time left. Playing in order and Caught up keep their place. For an audiobook, keep the chapter and author. With no known length, nothing is added.
- The mini player is hidden on the Queue, where the current item heads the screen. The space kept clear under the last row follows.

### Library

Mockups: [Library](mockups.html#library) ([dark](screens/library-dark.png), [light](screens/library-light.png)), [A category open](mockups.html#library-open) ([dark](screens/library-open-dark.png), [light](screens/library-open-light.png)), [Editing categories](mockups.html#library-edit) ([dark](screens/library-edit-dark.png), [light](screens/library-edit-light.png)), [Add to Library](mockups.html#library-add) ([dark](screens/library-add-dark.png), [light](screens/library-add-light.png)), [Audiobooks](mockups.html#audiobooks) ([dark](screens/audiobooks-dark.png), [light](screens/audiobooks-light.png)).

- Underlined tabs. In Progress shows its count when above zero. The tab's accessible name stays "In Progress", with the count as its description. The line under the title gives the count for the view shown.
- **Favorites** is a heading with its count over an always-open grid.
- **Categories** has a heading with Edit. Each category, and Other, is a row: a mosaic of its first four covers, its name, its number of podcasts, "N new" from the existing counts, and a chevron. Tapping opens the grid in place. Order, open state and empty wording stay. The accessible name adds the new count.
- With no categories, podcasts stay one grid with no heading, as now.
- **Dragging is unchanged**, including dropping on a closed category and holding over it to open it. The whole category row is the drop target.
- **Edit** closes all categories and shows rename and delete on each one the Listener made, then New category. Other is hidden and dragging is off meanwhile. Done, leaving the view or deleting the last category ends it. The existing dialogs' rules and errors stay.
- **Add** opens a sheet: Find a podcast (opens Search with the field focused), Add by feed URL (the existing form and its errors), Import OPML file, New category. How the import is going and its results show on Library as now. The separate Library menu goes.
- Audiobooks keeps its list, filters, connection notice and connection menu, restyled. Library's In Progress keeps audiobooks and episodes in their present groups.

### Search

Mockups: [Search](mockups.html#search) ([dark](screens/search-dark.png), [light](screens/search-light.png)), [Search results](mockups.html#search-results) ([dark](screens/search-results-dark.png), [light](screens/search-results-light.png)), [A pasted feed URL](mockups.html#search-feed) ([dark](screens/search-feed-dark.png), [light](screens/search-feed-light.png)), [A genre’s chart](mockups.html#genre) ([dark](screens/genre-dark.png), [light](screens/genre-light.png)), [Podcast preview](mockups.html#preview) ([dark](screens/preview-dark.png), [light](screens/preview-light.png)).

- One field, "Podcasts, episodes or a feed URL", with a clear button. The keyboard's search key submits. A submit button remains for assistive technology.
- **As the Listener types**, using the existing word matching and no network:
  - "In your library": up to five subscribed podcasts matching by title or author.
  - "Episodes in your library": up to five episodes matching by title, newest first, from the latest episodes, In Progress, the queue and downloads. The same episode shows once.
- **On submit**, the directory is searched as now and its results show under "Podcasts", without those already listed above. Editing the words hides stale directory results.
- Offline or when the directory fails, Library results stay and the present message shows in place of directory results. "No podcasts found" shows only when all are empty.
- **Feed URLs.** Text is treated as a feed URL when it contains `://`, in any case, or is one word shaped like a host followed by a path. The only result is "Add this feed", and submitting does the same. It uses the existing subscription flow, messages and errors, so an address that doesn't start with `http://` or `https://` gets that flow's error, and opens the podcast once added. **Such text is never sent to the directory**, even when malformed, because private feeds carry tokens in their URLs. Show only its host in the result row, or nothing of it when no host can be read, and don't log or store it outside that flow.
- **Browsing**: "Top shows" with the first five, ranked, and See all for the full chart. Below, every genre as a tile, two across. The tiles show even if the chart fails.
- Each of the 19 genres gets a fixed color and a simple drawn motif in the style of the prototype's eight. Use the app's genre names. Labels meet 4.5 to 1 and wrap to two lines. Motifs are decoration.
- A chart page has Back, its title and the ranked list. Ranks follow the order received. Coming back keeps the chart, the words and the results.
- **Subscribe** is a + named "Subscribe to" the title. Subscribing, Subscribed and errors behave as now.
- The **podcast preview** takes the podcast page's backdrop, header and inline description, with Subscribe as its main button. Its limits as a preview don't change. The directory gives no genre, so none is shown.

### Podcast page

Mockups: [Podcast page](mockups.html#podcast) ([dark](screens/podcast-dark.png), [light](screens/podcast-light.png)), [Play latest, Unplayed on](mockups.html#podcast-latest) ([dark](screens/podcast-latest-dark.png), [light](screens/podcast-latest-light.png)), [Searching episodes](mockups.html#podcast-search) ([dark](screens/podcast-search-dark.png), [light](screens/podcast-search-light.png)), [Podcast menu](mockups.html#podcast-menu) ([dark](screens/podcast-menu-dark.png), [light](screens/podcast-menu-light.png)).

- **Top row**: Back, favorite, and a menu that is always present. The Show details sheet goes.
- **Header**: cover, title, author and a category button. Below, the description through the existing sanitising and More and Less, collapsed to about two lines.
- **Continue listening** keeps its rules and words and adds a bar for the share heard when the length is known.
- **Play latest** takes its place when there is no Sequential playback position and the newest stored episode is unplayed. It reads Play latest, Resume latest or Pause, with the length or time left, and acts as that episode's ring. Its accessible name includes the title. It waits for Listening state and is disabled when the episode can't play offline.
- **One toolbar**: Episodes and Recently Added, then an Unplayed toggle, then search on Episodes. The toggle is named "Unplayed", shows that word while on, and applies to both tabs. Search opens in the toolbar's place. Closing, keeping words and searching older episodes work as now.
- **Add** becomes a bookmark, filled when added, here and on older episodes. Its name and pressed state stay.
- The row holding the **Sequential playback position** says "Sequential playback" after its date.
- A failed last refresh also shows as a short line under the header that opens the menu.
- **Menu**, titled with the podcast:
  - Category, with the current one. It and the header button open a list of categories, Other and New category, with the present saving and errors.
  - Refresh, with when it last refreshed, "Checked hourly", and the present busy state and errors. The sheet stays open to show them, and a refresh under way survives closing it.
  - **Mark all played**: after confirming how many, marks every unplayed stored episode of the podcast except the one loaded. Queue places and the Sequential playback position are untouched. Offered only once Listening state has loaded.
  - **Clear sequential playback** when there is a position. Otherwise **Play in order from the start**, which does what Play from here does on the first episode of the full **Episode order**, including episodes older than the Library stores. The order is assembled as now, without needing a starting episode, and an archived first episode is kept as any other reached in order. It shows the same waiting, failure and Retry. Offline it uses the saved order or reports the same failure.
  - Unsubscribe, apart and in red, with the present confirmation.

### Episode page

Mockups: [Episode page](mockups.html#episode) ([dark](screens/episode-dark.png), [light](screens/episode-light.png)), [Episode chapters](mockups.html#episode-chapters) ([dark](screens/episode-chapters-dark.png), [light](screens/episode-chapters-light.png)), [Episode transcript](mockups.html#episode-transcript) ([dark](screens/episode-transcript-dark.png), [light](screens/episode-transcript-light.png)).

- The cover's backdrop sits behind the top. The top row holds Back and the menu.
- A small cover beside the line of show, date, length and marker. The cover and the show's name open the podcast.
- **Main button**: Play, Resume, Pause or Play again, with the length, or a bar and the time left. It acts as the ring does and keeps the present waiting and offline rules.
- **Three actions** beneath, for Library episodes: Play next (Queued, which removes it), Download (the same states as the menu's tile) and Mark played (Unplayed). Interrupted, lost and failed downloads keep their message and actions below.
- **Sections**: Notes, Chapters with its count, Transcript, Links. Notes opens first. Chapters, Transcript and Links appear only when there is something in them. With only Notes, no tabs show.
- **Chapters** come from the same sources and rules as Now Playing. Before the episode is loaded that means **Published chapters** and **Show-notes chapters**. **Embedded chapters** join once the player has read them. A preview episode has Show-notes chapters only.
- One shared chapter list serves this page and Now Playing: number, title, start and length. The current chapter is marked with a bar and its time left, and earlier ones are dimmed with a check. Pictures, links and accessible names stay. Choosing a chapter does what a timestamp in the notes does.
- Notes sit on the page without a card, at about 17px. Sanitising is unchanged. Timestamps look like small play pills.
- The transcript keeps its search and its time buttons. Only the time starts audio here. Without a search, a "Jump to where you are" button scrolls to the cue at the saved position.
- Links is a grouped list with each link's words and short address.

### Queue

Mockups: [Queue](mockups.html#queue) ([dark](screens/queue-dark.png), [light](screens/queue-light.png)), [Queued episode swiped](mockups.html#queue-swipe) ([dark](screens/queue-swipe-dark.png), [light](screens/queue-swipe-light.png)), [Empty queue](mockups.html#queue-empty) ([dark](screens/queue-empty-dark.png), [light](screens/queue-empty-light.png)).

- **Listening time** is what is left of each episode divided by the podcast speed. Smart Speed and removed ads are not estimated.
- Under the title: the count and total listening time, with "at 1.25×" when the speed isn't 1. As now, the total needs every length.
- **Current card**, whenever something is loaded: cover, state (Now playing, Paused, Playing in order or Caught up), listening time left, title, and play or pause. The rest opens Now Playing. A failure shows here as the mini player would show it.
- When an ordinary episode is loaded and every length is known, the card adds a bar with a part for the current episode and one for each queued, "All done by" a clock time, and each row says "Starts at" a clock time. These assume listening starts now, use the locale's clock, and refresh each minute and on return to the app. Beyond a day ahead, leave clock times out.
- During Sequential playback the card says the queue waits. For that, an audiobook, a preview or an episode that will stop at its end, there is no bar and there are no clock times.
- **Download N** starts every queued episode with no download, or a failed or lost one. It shows in the card, or above the list when there is no card. It then reads "Downloading…" and "All downloaded". It is hidden offline.
- **Queue menu** beside the title: Download all and Clear queue. Clearing confirms the count, removes only the episodes counted, and offers Undo.
- **Rows** sit under "Up next", and the list keeps its accessible name. The line under the title is unchanged. Below it go the downloaded mark, the start time and any download under way. The play button looks like the shared ring. "Drag to reorder" is a hint beside the heading.
- Swipe uncovers Top and Remove. The handle's menu gains Move to top and keeps everything else. Dragging, focus and announcements stay.
- **Suggested from Favorites**: up to three episodes from favorite podcasts among the latest episodes, newest first, neither played, started, queued nor loaded. The + adds to the end of the queue. The section is absent with none. An empty queue says that episodes can be added by swiping or from their menu.

### Downloads

Mockups: [Downloads](mockups.html#downloads) ([dark](screens/downloads-dark.png), [light](screens/downloads-light.png)), [Download swiped](mockups.html#downloads-swipe) ([dark](screens/downloads-swipe-dark.png), [light](screens/downloads-swipe-light.png)), [Selecting downloads](mockups.html#downloads-select) ([dark](screens/downloads-select-dark.png), [light](screens/downloads-select-light.png)).

- **Summary card**: the total as counted today, "on this iPhone", and a bar with a legend for Episodes, Audiobooks and Played. Empty parts are left out. The legend carries the amounts for assistive technology.
- The screen now follows the Listening state of downloaded episodes. Until it is known, an episode counts as unplayed.
- **Groups**, in order: Downloading, Episodes, Audiobooks, Played, Lost. Within each, the present order. Interrupted and failed episodes stay under Downloading, and every audiobook stays under Audiobooks. Each existing group keeps its accessible name, Episodes being "Downloaded episodes".
- **Clear N played episodes** shows the space it frees and asks first. It never includes the loaded episode or audiobooks.
- **A finished episode** uses the shared row: tap opens, hold opens the menu, the ring plays. The line above the title is the show and the marker alone. Length or time left and size go on a line of their own below the title. The "i" button goes. A download with no episode details stays "Unknown episode" and can only be deleted.
- **A downloaded, current audiobook** opens paused on tap and plays from its ring. A book the Listener has finished keeps its check.
- **Delete** is behind a swipe and is also a button reachable by VoiceOver and keyboard. Deleting the loaded item stops it, as now.
- **A running download** shows bytes so far of the total and a ring that fills and cancels. With no known total the ring is indeterminate. The ring holds the present progress bar and its name, beside a button named "Cancel download".
- Interrupted, failed, lost and outdated downloads keep their present words and visible actions.
- **Select** appears when something has finished downloading. Rows get checkboxes, and playing, opening, swiping and pull to refresh are off. The card offers Select all and Delete with the count and size. Delete asks first. Done or leaving the screen ends it. Items that vanish drop out of the selection.

### Now Playing

Mockups: [Now Playing](mockups.html#playing) ([dark](screens/playing-dark.png), [light](screens/playing-light.png)), [Paused](mockups.html#playing-paused) ([dark](screens/playing-paused-dark.png), [light](screens/playing-paused-light.png)), [Playing in order](mockups.html#playing-order) ([dark](screens/playing-order-dark.png), [light](screens/playing-order-light.png)), [Audiobook playing](mockups.html#book) ([dark](screens/book-dark.png), [light](screens/book-light.png)).

- **Backdrop**: the same blurred cover, more saturated and under a lighter wash. No color is read from the picture. **Text must reach 4.5 to 1 over an all-black and an all-white cover in both themes.** Get as close to the prototype as that allows, using a lighter wash behind the cover and a denser one behind text. The same rule covers the podcast, preview and episode pages.
- **Top row**: Close, the system output picker in the middle, and the episode menu. The picker stays native, keeps device names out of the page, and hides whenever a sheet, panel or drag would cover or move it. Audiobooks and preview episodes have no menu.
- The menu needs the loaded episode's publication date and whether it has a transcript. Look both up in the Library, so they are right after native advancement and relaunch too. An episode reached in Sequential playback but not yet kept has no menu.
- **Cover and titles**: the cover and the podcast's name both open the podcast wherever the cover can today. The cover eases to about 88% while paused. It still gives up height first on short screens. Titles may take two lines.
- **Pull down** from the top row or the cover closes Now Playing. It follows the finger, and an interruption leaves nothing shifted. It never starts on the seek bar or a control.
- **Chapters**: one pill with previous, the title and place, and next. Behavior is unchanged. The title opens the Chapters panel.
- **Seek bar**: thicker, as drawn, still divided by chapter and still one accessible slider. Beneath it: elapsed, "Ends 1:31 PM" with "at 1.25×" when not at normal speed, and time remaining with a minus sign. With no known length, only elapsed shows.
- For an audiobook the bar and both times cover the chapter, and the middle reads the percentage and listening time left in the book.
- **Up next**, under the controls for an ordinary episode: the cover and title of the next queued episode, which opens the Queue panel, and a Next button that does what the lock screen's does. With nothing queued it reads "Nothing up next". An episode that will stop at its end shows neither.
- **Playing in order**, Caught up, "Last available episode" and Next keep their words in the same spot. The words open the Queue panel.
- Error panels keep their content and place.
- **Foot**, at most five: Speed, Sleep, up to two panels, Queue. The two panels are the first two available of Transcript, Chapters and Notes. An audiobook has Speed, Sleep, Chapters when it has them, and Details. Speed drops trailing zeros here ("1.25×", "1.5×") and keeps its effects mark and full accessible name.

### Panels inside Now Playing

Mockups: [Transcript panel](mockups.html#panel-transcript) ([dark](screens/panel-transcript-dark.png), [light](screens/panel-transcript-light.png)), [Chapters panel](mockups.html#panel-chapters) ([dark](screens/panel-chapters-dark.png), [light](screens/panel-chapters-light.png)), [Notes panel](mockups.html#panel-notes) ([dark](screens/panel-notes-dark.png), [light](screens/panel-notes-light.png)), [Queue panel](mockups.html#panel-queue) ([dark](screens/panel-queue-dark.png), [light](screens/panel-queue-light.png)), [Queue panel in order](mockups.html#panel-order) ([dark](screens/panel-order-dark.png), [light](screens/panel-order-light.png)), [Book details panel](mockups.html#book-details) ([dark](screens/book-details-dark.png), [light](screens/book-details-light.png)).

- A panel replaces the cover and titles. Its head has a small cover, the title and the current chapter or show, and Close. Tapping the head also returns. Tabs switch panels. Only the body scrolls. The seek bar, times and smaller controls stay below.
- Panels: Transcript, Chapters, Notes, Queue. For an audiobook: Chapters, Details. A preview episode has no Transcript. Availability follows what the episode has.
- Opening moves focus to the panel and closing returns it. The open panel isn't saved across launches.
- When another episode starts, the same panel shows for it. If it lacks that panel, Queue shows, or for an audiobook Details. If playback fails, the panel closes to show the error.
- In landscape or with very large text, where both can't fit, the panel may fill the screen with only play and pause.
- **Chapters** uses the shared list, opens at the current chapter, and stays open after a choice. Audiobook chapters keep exact lengths. This replaces the chapter dialog.
- **Notes** shows the sanitised notes with working timestamps and links, and the present loading, empty and failure words.
- **Transcript** is fetched only when its panel is first opened, and held in memory as now. Text stays plain text.
  - The current cue is the last one starting at or before the position. Both are on the original recording's clock, so **Prepared recordings** need no conversion.
  - The current cue is at full strength and marked as current for assistive technology. Others are dimmed but stay legible. Changes are not announced.
  - The list keeps the current cue in the upper third. Scrolling by hand stops following and shows "Back to current". Choosing a cue resumes following.
  - Tapping a timed cue seeks there and keeps playing or paused. Search, behind an icon in the head, reuses the existing matching and count. Choosing a result clears the search and seeks.
  - With no timed cues it is plain, full-strength text. Long transcripts must scroll smoothly, redrawing only on a change of cue.
- **Queue** lists the Manual queue with a ring to play and a button to remove, with Undo. Tapping a title opens the episode. Edit queue closes Now Playing and opens the Queue tab. Reordering stays there.
- During Sequential playback the Queue panel lists up to the next 20 episodes of the Episode order, taken from the copy saved on the device, read only. Without that copy it lists only the next one. It says how many episodes wait in the Manual queue.
- **Details** shows everything the book details dialog shows now, with the same download actions, under a larger cover. Unsupported books in Library still open the dialog.

### Speed, sound and skips

Mockups: [Speed](mockups.html#speed) ([dark](screens/speed-dark.png), [light](screens/speed-light.png)), [Skip lengths](mockups.html#skips) ([dark](screens/skips-dark.png), [light](screens/skips-light.png)).

- Speed opens a sheet over the player in place of the drawer.
- The value shows two decimals between − and +, which step by 0.05 within the present range and repeat while held. To assistive technology the value is one adjustable control.
- Beneath: "Saves 12 min on this episode", "Adds 5 min to this episode" or "Normal speed", from the time left. It is left out with no known length or nothing loaded.
- Presets: 1×, 1.25×, 1.5×, 1.75×, 2×. The matching one is marked.
- Voice Boost and Smart Speed keep their hints and are absent for audiobooks.
- Skip back and Skip forward rows open one sheet with both sets of the present choices. Done returns to where it came from. Holding a skip button opens the same sheet.
- Audiobooks and podcasts keep their separate speeds.

### Sleep timer

Mockup: [Sleep timer](mockups.html#sleep) ([dark](screens/sleep-dark.png), [light](screens/sleep-light.png)).

- **Native code owns the timer**, in the shared player, because the page is stopped while the phone is locked. The page sets and clears it and draws what native code reports. This is the only planned change to Swift and the bridge.
- Choices: 5, 15, 30, 45 or 60 minutes; End of chapter, when there are chapters; End of episode or End of book. One timer at a time. Setting another replaces it.
- The shape settled on for this spec, after the prototype's choices:

```
SleepTimer = { kind: 'duration', endsAt }            // wall clock
           | { kind: 'chapterEnd', item, endsAtPosition }
           | { kind: 'itemEnd', item }
```

- **Duration** counts wall-clock time from when it is set, through pauses, interruptions and changes of episode. At zero it pauses and clears. If it ran out while paused or suspended, it clears without effect, and never pauses some later listening.
- **End of chapter** is given the chapter's end on the original clock, so speed, Smart Speed and removed **Ad breaks** are all handled through the **Timing map**. The page supplies that end, since only it knows every chapter source. Reaching it by playing pauses there. Seeking by hand out of the chapter, either way, clears the timer. In the last chapter it acts as End of episode.
- **End of episode** lets the episode finish and be recorded exactly as now. Whatever would follow, from the Manual queue or the Episode order, is loaded and left paused, using the path native code already has for an end that mustn't play on. With nothing to follow, the usual end applies. An end that isn't counted as finishing leaves the timer set. A book finishes as usual.
- Choosing another item, Next, stopping, signing out or unsubscribing from that podcast clears a chapter or item timer. A duration timer survives all but stopping and signing out.
- Expiry is a pause by the Listener: the place is saved, the playback log says the sleep timer paused, and an interruption ending later must not resume.
- Commands that concern the loaded item name it, like other such commands. The timer is part of the state a returning or new page reads. No events are sent in the background. The timer doesn't outlive the app.
- The foot shows minutes left, "Chapter", "Episode" or "Book", highlighted. The sheet shows the time left, marks the choice and offers Turn off timer.

### Settings

Mockups: [Settings](mockups.html#settings) ([dark](screens/settings-dark.png), [light](screens/settings-light.png)), [Account](mockups.html#account) ([dark](screens/account-dark.png), [light](screens/account-light.png)).

- Back and the large title, then groups. The mini player stays.
- **Account row**: the email's initial, the email and "TinCan account", or that alone when the email isn't known. It opens the account page with Change password, using the present form and messages, and Sign out. Without a usable session the row reads "TinCan account" and only Sign out is offered.
- Sign out asks first: "Signing out removes your downloads and preferences from this iPhone. Your library stays in your account." Failure shows as now.
- **Playback**: Speed, Skip back and forward, Voice Boost, Smart Speed, and Automatically skip ads for eligible accounts with its full present explanation. These are the podcast settings, also while an audiobook is loaded, so the player must expose and set them whichever is loaded. Native code already holds podcast effects aside during a book. It can't take a podcast speed then, so the player sends that speed as soon as no book is loaded.
- **App**: Appearance, opening the three choices with the present hint; Audiobookshelf, showing Connected, Not connected or that it needs attention, and opening every present control and message; Import OPML file, showing the same busy state and results here; Copy playback log, keeping its hint and the fallback for copying by hand.

### Boundaries

- No backend, schema or dependency change. Swift and the bridge change only for the sleep timer. ADR 1 to ADR 5 stand.
- Apart from the sleep timer, playback, sync, downloads, ad skipping and Sequential playback behave as they do. New bulk actions are made of the existing single ones.
- Only the navigation history and whether the shelf had items are newly stored, inside the existing saved view. Bulk listening changes go through the listening store, a few at a time so that a hundred are not in flight together.
- Update the repository's notes on search, the output picker, the native queue and the playback log where they describe what changed.

### Where the app differs from the prototype

- The tab bar keeps its clear glass. Theme colors, formats and existing wording are the app's.
- The Ad-free marker keeps its exact line on the Queue, Downloads and the episode page. On Downloads, length and size move below the title.
- Undo covers Listening state and the queue only. Deleting downloads from a menu or in bulk asks first.
- Directory search waits for submit. Library episodes come from those near at hand. A feed URL shows only its host.
- Mark played leaves the queue and playback as it does today. Mark all played asks first.
- Play from here, Clear sequential playback and caught-up sequences keep their present rules. Rows in the Queue panel during Sequential playback can't be started.
- On the episode page only a cue's time plays. Links is hidden when empty.
- The output picker is the system's. The "more" button is absent for audiobooks.
- Library's In Progress stays grouped, and the audiobook connection menu stays. Names under covers may take two lines.
- Settings keeps the mini player and the full ad-skipping explanation.
- "All caught up" on Latest is dropped. The sample text and the fixed clock are only samples.

## Testing Decisions

- **Main seam: the whole app**, rendered with the existing fake iPhone services and driven as a Listener would. No new seam. The sleep timer extends the existing fake native audio behind that same seam.
- A good test acts through roles, names, taps and touches, and checks what shows, what the fake native audio was asked to play and what the fake backend saved. It doesn't check class names, styles or component state.
- **The existing Ad-free marker test is the guard.** Its expectations for each line stay as they are. Only the steps that reach a screen may change, such as looking for an episode inside the list when the shelf shows it too. Add the same check for the new places.
- Cover, at that seam:
  - Navigation: back through several levels, from each tab, to and from Now Playing, repeats, the limit, unsubscribing, restoring old and new saved views, and edge swipe.
  - Swipes and menu: each action in each state, one gesture at a time, accessible alternatives, and Undo, including after a later change elsewhere.
  - Latest: order across episodes and books, the loaded item left out, empty and failed sources.
  - Library: category names and counts, Edit, Add and the existing drags.
  - Search: local results offline, submit, and that no URL-like text reaches the directory.
  - Podcast page: Play latest against Continue listening, the toolbar, refresh errors, Mark all played, and starting from the first archived episode.
  - Episode page: each state of the main button and actions, and which sections show.
  - Queue: totals and clock times with a fixed clock, unknown lengths, each playback mode, bulk download, clearing and suggestions.
  - Downloads: groups, totals, clearing, selection, and every download state.
  - Now Playing: which panels and foot buttons show, carrying panels across episodes, following and seeking in timed and untimed transcripts, and the output picker hiding.
  - Settings: each playback setting with nothing loaded and with a book loaded, and signing out.
- **Sleep timer in the app**: choices offered, what is sent, what shows, and the state after returning from the background.
- **Sleep timer in Swift**, in the existing native test target: expiry while playing, paused and interrupted; chapter ends across seeks, speed changes and ad breaks; the end of an item with a queue, a sequence and neither; replacement and clearing; a stale command.
- **WebKit layout checks**: the existing suite, extended for the toolbar, five foot buttons, an open panel, a sheet and the selection bar on the smallest phone, and for sheets and panels hiding the output picker.
- **Prior art**: the tests for episode rows and menus, returning to a place, queue swiping and dragging, audiobook swipes, library order, chapters, transcripts, downloads, search, settings, the audio output and the native queue and interruptions.
- Existing tests change how they reach a control. What they prove about playback, order, sync and privacy must not weaken. Put common steps, such as opening a setting or choosing a menu action, in the shared test helpers.
- **Look**: compare each built screen with its mockup in WebKit at 390 × 844 and 320 × 568, in both themes, with long titles. Measure contrast over black and white covers.
- **On a real iPhone**, following the phone checks notes: once after the gestures and sheets land, and once for the sleep timer, with about two minutes locked using End of episode near an episode's end. The longer durations are proven in native tests.

## Out of Scope

- Searching every stored episode of the Library, or all feeds, from Search. That needs a backend index.
- Reading embedded chapters before an episode is loaded.
- Reordering by drag inside the Now Playing panel, and jumping within an Episode order there.
- Undo for deleted downloads and categories.
- Custom sleep durations, fading volume, shaking to extend, and sleep controls on the lock screen.
- Sharing, CarPlay, widgets, notifications and new sort orders.
- A new palette, typeface, app icon or launch screen, and any change to the tab bar's glass.
- Redesigning sign-in, password recovery and the retired web page.
- Automatic downloads, and estimating time saved by Smart Speed or ad removal.

## Further Notes

- **This spec replaces** parts of earlier ones wherever they disagree: the [sleeker look](../iphone-sleeker-look/spec.md) (tabs, chips, header buttons, solid accent, menu order, the exclusion of swipes and a sleep timer, Downloads rows, Now Playing's times and foot), [Latest and the Queue](../iphone-latest-and-queue/spec.md), [chapters and transcripts](../tincan-chapters-and-transcripts/spec.md) (transcripts only on the episode page, no following), [sequential playback](../sequential-playback/spec.md) (Play from here first and filled) and the [audiobook list](../audiobook-library-list/spec.md) (its exclusion of a redesign of Downloads and Now Playing). The [liquid glass](../iphone-liquid-glass/spec.md) tab bar stands.
- **Suggested order.** Each step should leave the app usable.
  1. Navigation history and the gear's placement.
  2. Shared look, sheet, messages and Undo, then the episode menu and swipes.
  3. Downloads, Search and Settings.
  4. Episode page, podcast page and preview.
  5. Queue, then the In Progress shelf and the bars.
  6. Library.
  7. Now Playing's layout and the speed sheet, then its panels, then the follow-along transcript.
  8. Sleep timer, which can be built alongside anything after step 2.
- Until a destination exists, don't show its control. Before the panels exist, the foot keeps opening the episode page and the Queue.
- The choices most worth a second look on a phone: Delete on Downloads is harder to find, the edge swipe and row swipes share the screen, and five foot buttons are tight on small phones.
- "Sleep timer" and "Up next" are new interface words with no glossary entry. Consider adding the sleep timer with `/domain-modeling`.
