# 04: Skip forward from the mini player

**What to build:** The mini player gains a skip-forward button and shows the time left. A dot on the Downloads tab shows that a download is running.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 43–46

**Spec sections:** "Bars at the foot", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Latest](../mockups.html#latest) | [light](../screens/latest-light.png) | [dark](../screens/latest-dark.png) |

The tab bar's glass, rim, lens, icons, size and order stay as they are. The prototype's blur is not adopted.

- [x] A skip-forward button after Play uses the chosen length and is left out when playback has failed.
- [x] The second line shows the show and the time left. Playing in order and Caught up keep their place. An audiobook keeps its chapter and author. With no known length nothing is added.
- [x] The time left updates without redrawing the rest of the app.
- [x] A small dot marks the Downloads tab while any episode or book is downloading and that tab isn't selected. Its accessible name says so.
- [x] Whole-app tests cover skipping, each form of the second line, and the dot. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- The time left follows whatever the line held before, in every form: `Show · 30 min left`, `Show · Playing in order · 30 min left`, `Chapter · Author · 6 hr left`. The prototype leaves it out during Sequential playback; the spec names only an unknown length as the case where nothing is added.
- It is recorded time, as in episode rows, and for an audiobook it covers the whole book.
- Where the show would be left only a few letters, the time left moves to a line below. The mini player then grows by about 12 points and still fits the space kept clear for it.
- The Downloads tab's accessible name becomes "Downloads, downloading". Interrupted and failed downloads don't mark it.
