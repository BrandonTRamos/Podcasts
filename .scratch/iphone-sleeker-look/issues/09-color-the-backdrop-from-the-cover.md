# 09: Color the backdrop from the cover

**What to build:** The top of a podcast's page and the whole of Now Playing take a soft backdrop from the cover, with text readable over any of them.

**Blocked by:** 07 (Give the podcast page one clear action), 08 (Put Now Playing's controls on the page)

**Status:** done

**Spec stories:** 37, 46, 53, 54, 61

**Spec sections:** "Backdrop from the cover", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |
| [Now Playing](../mockups.html#playing) | [light](../screens/playing-light.png) | [dark](../screens/playing-dark.png) |

Build one backdrop and use it on both screens. It is a blurred copy of the picture behind a wash of the page color. Don't read the picture's pixels: publishers' servers often forbid it.

- [x] A podcast's page has it behind the header, fading to the plain page and scrolling with it. Now Playing has it over the whole screen.
- [x] On Now Playing it follows the picture shown: a podcast's, a chapter's or an audiobook's.
- [x] With no picture, or one that fails to load, the page is plain, with no gap or broken image. A whole-app test covers this.
- [x] All text over it has a contrast of at least 4.5 to 1, in both themes, over an all-black and an all-white cover. Record the measured figures under Comments.
- [x] It is hidden from assistive technology, takes no taps and causes no sideways scrolling.
- [x] There is no visible edge where it ends. Scrolling and opening Now Playing stay smooth in WebKit. If not, blur a small copy and enlarge it.
- [x] The Ad-free marker is as readable as before on rows under the backdrop.
- [x] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.

## Comments

Contrast, measured in WebKit from the pixels behind each piece of text, at both sizes. The lowest of each:

| Over the backdrop | Light, black cover | Light, white cover | Dark, black cover | Dark, white cover |
| --- | --- | --- | --- | --- |
| Podcast page: Library (ink at 82%) | 6.00 | 8.60 | 11.26 | 5.97 |
| Podcast page: author and category | 7.29 | 10.07 | 12.59 | 7.61 |
| Podcast page: Show details | 7.58 | 10.89 | 14.95 | 9.19 |
| Podcast page: Unplayed and dates (muted) | 5.65 | 6.16 | 8.62 | above 7.80 |
| Now Playing: title, name and place in the chapters | 6.76 | 9.53 | 12.56 | 7.72 |
| The same with the speed open | 7.13 | 10.16 | above 11.30 | 6.87 |
| Now Playing: Playing in order | 9.12 | 11.48 | 14.86 | 11.04 |
| Now Playing: words at the foot | 9.78 | 9.78 | 11.30 | 11.30 |

- Words on cards over it (tabs, the speed's hints) are no lower than 5.63, and don't depend on the cover. The podcast page's figures include one with no Continue listening, where the filters sit highest, and Now Playing's include a book and a preview episode.
- The Ad-free marker's rows start where the wash is all but solid, so the marker is the accent color on the page color, as before.
- The picture is blurred at a quarter of its size and enlarged from the start, as that costs less. In Linux WebKit, scrolling has the same frame times with and without it. Only ticket 11 can show how it feels on the iPhone.
- With Reduce Transparency on, both screens are plain.
- A cover that fails to load is now the plain square that a podcast with no cover has, on every screen, where WebKit drew a broken picture.
- Under a notice, such as the one for being offline, the podcast page's backdrop fades in as well as out, as the page starts lower down.
- The words at Now Playing's foot are now ink at 88%. Behind the open speed drawer the page's color fades in, so it shows no box.
- The episode's page now stands in 20px, so its cover, notes and way back are in line, as in its mockup.
