# 03: Give every screen the same tabs, chips, buttons and rows

**What to build:** Tabs, filter chips, header buttons, episode rows, loading lists and empty screens take one shared look wherever they already appear.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 14–19, 21, 23, 42

**Spec sections:** "Shared look", "Ad-free marker: must not change", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |
| [Library](../mockups.html#library) | [light](../screens/library-light.png) | [dark](../screens/library-dark.png) |
| [Audiobooks](../mockups.html#audiobooks) | [light](../screens/audiobooks-light.png) | [dark](../screens/audiobooks-dark.png) |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |

This is the shared styling only. What each control does stays, apart from the new buttons on empty screens. Cards and grouped rows arrive with the first tickets that use them.

- [x] The app's navy and cream theme is kept, with the prototype's color roles mapped onto it. The warm color is the existing favorite-star color. Destructive red is the existing remove color, with a readable red for text in each theme. Add the blue and grey chart colors that later tickets use for bars.
- [x] Tabs in Library and on a podcast's page are underlined text. Their roles, names and keyboard behavior stay. The theme choice in Settings is left for ticket 15.
- [x] Filter chips have a filled background and the chosen one is filled with ink. A row of chips scrolls sideways when it doesn't fit.
- [x] Header buttons sit in a soft circle, translucent over a backdrop. Back is a pill whose long names end in an ellipsis. Every target is at least 44 by 44 points.
- [x] Episode rows keep their content and order. The new-episode dot is warm, the downloaded mark is a small download icon, Queued gains a small queue icon, and the ring of the episode playing is filled with the accent. Both marks keep their words for assistive technology.
- [x] Lists that are loading show a few placeholder rows. The present loading words stay for assistive technology, and returning to a place in a list still waits for loading to end.
- [x] Empty screens keep their words and add one button: "Find a podcast" on Latest with no episodes and Library with no podcasts, "Show all" for an empty Latest filter, "Browse Latest" for empty In Progress and "Go to Latest" for empty Downloads.
- [x] Shared values live in the theme and each shared piece in one place. Reduced motion and reduced transparency are respected. The tab bar is unchanged.
- [x] Whole-app tests cover each empty screen's button and the unchanged behavior of tabs and filters. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [x] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- The shared ring follows the mockups throughout: a soft disc at rest, the arc only once there is a share heard, and a bare check for a finished book. Audiobook rows and the Queue use the same download icon.
- Empty lists with no button, such as the Queue and Search, take the same look. "No episodes in progress." under audiobooks gets no button, as In Progress isn't empty then.
- An episode's sections stay chips until ticket 18 makes them tabs. Show notes and Now Playing's top row are unchanged.
- Empty screens open a tab through the `OpenTab` context, so each screen needs no prop for it.
