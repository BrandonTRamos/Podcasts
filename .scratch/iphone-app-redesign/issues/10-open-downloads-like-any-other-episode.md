# 10: Open downloads like any other episode

**What to build:** On Downloads, tapping an episode opens it and only its ring plays. Delete sits behind a swipe, and a running download cancels from its ring.

**Blocked by:** 08 (Swipe an episode to queue it or mark it played)

**Status:** ready-for-agent

**Spec stories:** 102, 106–109

**Spec sections:** "Downloads", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Downloads](../mockups.html#downloads) | [light](../screens/downloads-light.png) | [dark](../screens/downloads-dark.png) |
| [Download swiped](../mockups.html#downloads-swipe) | [light](../screens/downloads-swipe-light.png) | [dark](../screens/downloads-swipe-dark.png) |

Reuse the shared episode row and the swipe from ticket 08. The storage summary, the Played group and selection are ticket 11.

- [ ] A downloaded episode uses the shared row: a tap opens it, a hold opens its menu and the ring plays.
- [ ] The line above the title is the show and the Ad-free marker alone. Length or time left and size go on their own line below the title. The "i" button is gone.
- [ ] The screen follows the Listening state of downloaded episodes.
- [ ] Groups run Downloading, Episodes, Audiobooks, Lost, in the present order within each. Interrupted and failed episodes stay under Downloading and every audiobook under Audiobooks. Existing groups keep their accessible names.
- [ ] An "Unknown episode" can only be deleted.
- [ ] A downloaded, current audiobook opens paused on tap and plays from its ring. A book the Listener has finished keeps its check.
- [ ] Delete is behind a left swipe for episodes and audiobooks, acts at once, and is also a button reachable by VoiceOver and keyboard. Deleting the loaded item stops it.
- [ ] A running download shows bytes so far of the total and a ring that fills, or is indeterminate with no known total. It keeps the present progress bar and name beside a button named "Cancel download".
- [ ] Interrupted, failed, lost and outdated downloads keep their words and visible actions. Tapping an unfinished episode's title still opens it.
- [ ] Whole-app tests cover opening, playing and deleting in every download state, for episodes and audiobooks. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
