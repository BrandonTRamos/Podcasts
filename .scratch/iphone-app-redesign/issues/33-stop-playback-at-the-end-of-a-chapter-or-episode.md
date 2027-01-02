# 33: Stop playback at the end of a chapter or episode

**What to build:** The sleep timer can also stop at the end of the current chapter, episode or book.

**Blocked by:** 32 (Stop playback after a set time)

**Status:** ready-for-agent

**Spec stories:** 147, 148, 152

**Spec sections:** "Sleep timer", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Sleep timer](../mockups.html#sleep) | [light](../screens/sleep-light.png) | [dark](../screens/sleep-dark.png) |

This adds the chapter and item kinds of the shape in ticket 32. For the end of an item, use the path native code already has for an end that mustn't play on.

- [ ] The sheet adds End of chapter when there are chapters, and End of episode or End of book. The foot shows "Chapter", "Episode" or "Book".
- [ ] The page supplies the chapter's end on the original clock. Reaching it by playing pauses there, whatever the speed, Smart Speed or removed Ad breaks.
- [ ] Seeking by hand out of the chapter, either way, clears the timer. In the last chapter it acts as End of episode.
- [ ] At the end of an episode it finishes and is recorded exactly as now. Whatever would follow from the Manual queue or the Episode order is loaded and left paused. With nothing to follow the usual end applies, and a book finishes as usual.
- [ ] An end that isn't counted as finishing leaves the timer set.
- [ ] Choosing another item, Next, stopping, signing out or unsubscribing from that podcast clears these timers.
- [ ] Commands name the loaded item, and a stale one does nothing.
- [ ] Native tests cover chapter ends across seeks, speed changes and Ad breaks, the end of an item with a queue, a sequence and neither, clearing, and a stale command.
- [ ] The repository's notes on the native queue describe the timer.
- [ ] Whole-app tests cover which choices show and what each sends. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
