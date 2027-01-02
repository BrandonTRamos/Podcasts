# 27: Redesign Now Playing and pull it down to close

**What to build:** Now Playing shows more of the cover's color, a chapter bar, the time this will end, and closes with a pull down.

**Blocked by:** 17 (Act on an episode from its page)

**Status:** ready-for-agent

**Spec stories:** 110–112, 114–117, 119–121

**Spec sections:** "Now Playing", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Now Playing](../mockups.html#playing) | [light](../screens/playing-light.png) | [dark](../screens/playing-dark.png) |
| [Paused](../mockups.html#playing-paused) | [light](../screens/playing-paused-light.png) | [dark](../screens/playing-paused-dark.png) |
| [Playing in order](../mockups.html#playing-order) | [light](../screens/playing-order-light.png) | [dark](../screens/playing-order-dark.png) |
| [Audiobook playing](../mockups.html#book) | [light](../screens/book-light.png) | [dark](../screens/book-dark.png) |

Now Playing's main component is close to the repository's file size limit. Move the mini player and the seek bar out first. Until later tickets land, the foot keeps opening the episode page, book details and the Queue, and the chapter title keeps opening the chapter dialog. Keep the Sleep button if ticket 32 has landed. Up next is ticket 30 and the menu is ticket 28.

- [ ] The backdrop is more saturated under a lighter wash behind the cover and a denser one behind text. Text reaches 4.5 to 1 over an all-black and an all-white cover in both themes.
- [ ] Close is at the left and the system output picker in the middle, with room for the device name. The picker stays native and device names stay out of the page.
- [ ] The cover and the podcast's name both open the podcast wherever the cover can today. Titles may take two lines.
- [ ] The cover eases to about 88% while paused and still gives up height first on short screens.
- [ ] Pulling down from the top row or the cover closes Now Playing. It follows the finger, an interruption leaves nothing shifted, it never starts on the seek bar or a control, and the output picker hides while it moves.
- [ ] Previous, the chapter's title and place, and next share one pill. Their behavior is unchanged.
- [ ] The seek bar is thicker, still divided by chapter and still one accessible slider. Beneath it: elapsed, "Ends 1:31 PM" with "at 1.25×" when not at normal speed, and time remaining with a minus sign. With no known length only elapsed shows.
- [ ] For an audiobook the bar and both times cover the chapter, and the middle reads the percentage and listening time left in the book.
- [ ] Playing in order, Caught up, "Last available episode" and Next keep their words in one compact row. Error panels keep their content and place.
- [ ] The repository's notes on the output picker describe its new place.
- [ ] Whole-app tests cover the times with a fixed clock, opening the podcast from its name, and pulling down. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
