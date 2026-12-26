# 09: Color the backdrop from the cover

**What to build:** The top of a podcast's page and the whole of Now Playing take a soft backdrop from the cover, with text readable over any of them.

**Blocked by:** 07 (Give the podcast page one clear action), 08 (Put Now Playing's controls on the page)

**Status:** ready-for-agent

**Spec stories:** 37, 46, 53, 54, 61

**Spec sections:** "Backdrop from the cover", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |
| [Now Playing](../mockups.html#playing) | [light](../screens/playing-light.png) | [dark](../screens/playing-dark.png) |

Build one backdrop and use it on both screens. It is a blurred copy of the picture behind a wash of the page color. Don't read the picture's pixels: publishers' servers often forbid it.

- [ ] A podcast's page has it behind the header, fading to the plain page and scrolling with it. Now Playing has it over the whole screen.
- [ ] On Now Playing it follows the picture shown: a podcast's, a chapter's or an audiobook's.
- [ ] With no picture, or one that fails to load, the page is plain, with no gap or broken image. A whole-app test covers this.
- [ ] All text over it has a contrast of at least 4.5 to 1, in both themes, over an all-black and an all-white cover. Record the measured figures under Comments.
- [ ] It is hidden from assistive technology, takes no taps and causes no sideways scrolling.
- [ ] There is no visible edge where it ends. Scrolling and opening Now Playing stay smooth in WebKit. If not, blur a small copy and enlarge it.
- [ ] The Ad-free marker is as readable as before on rows under the backdrop.
- [ ] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.
