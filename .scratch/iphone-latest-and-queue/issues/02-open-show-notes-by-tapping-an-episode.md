# 02: Open show notes by tapping an episode, and play with one button

**What to build:** On Latest, In Progress, a podcast's page and a podcast's preview, tapping an episode's row opens its show notes. Only its play button plays it, and that button shows the length or the time left.

**Blocked by:** 01 (Return to your place in a list)

**Status:** done

**Spec stories:** 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 39, 45

[Spec](../spec.md) · [Mockups](../mockups.html)

- [x] Tapping the title, or any part of the card that isn't a control, opens show notes and plays nothing. The title is the row's real button. A scroll that starts on a row opens nothing.
- [x] The play button is a pill with one of: progress and time left; the length; the time in, if started with no known length; or "Play". It pauses the episode while that plays. Its touch target is at least 44 points high.
- [x] Assistive technology can reach the play button. Its name starts with Play or Pause, then has the title, then the length or time left.
- [x] Playing uses the same saved place as before, and takes the episode off the **Manual queue** as before. A preview still plays without saving anything.
- [x] New, Played, Queued and Downloaded show beside or below the pill. A running or failed download keeps its line.
- [x] The podcast (in mixed lists) and the date are above the title. This year's dates leave out the year. Dates elsewhere don't change.
- [x] Offline with no download, the play button is disabled, "Not available offline" shows, and the row still opens show notes.
- [x] The "i" is gone from these rows, and stays on Downloads and, until ticket 04, the Queue. The episode menu is unchanged. A podcast's page keeps its Add button.
- [x] Whole-app tests cover each of these on all four kinds of list. Existing tests that played an episode by its title use the play button, and check no less about playback than before.
- [x] Matches the mockup of Latest, but for its header, in WebKit at 390 × 844 and 320 × 568, in both themes, with long titles and the mini player showing.

## Comments

**In WebKit** at 390 × 844 and 320 × 568, light and dark, with the mini player and long titles: nothing runs off a row, and the pill is 36 px high with a 44 px target. A finger scrolling from a row moved Latest and opened nothing. A tap on the artwork opened show notes without playing, and a tap on the pill played.

**Choices where the spec leaves room**

- A tap on a card that closes an open menu does only that. A tap on a title still opens its notes.
- Pause keeps working offline for an episode that isn't downloaded. Only starting one is disabled.
- A length the feed gives as 0 counts as unknown, as in the Queue.
- A played episode's button shows its whole length, with "Played" beside it.
- On a podcast's page the menu and Add stay in their own column, as before. On Latest and In Progress the menu moves level with the pill, as in the mockup.
- The Queue's rows, merged first, now use this ticket's `EpisodeCard` for their tap.

**After review**

- A row's menu is named "More actions for" and the title, as in the Queue, on Latest, In Progress and a podcast's page. Downloads has no such menu, and its "i" already names its episode.
