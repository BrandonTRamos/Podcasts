# 07: Check Latest and the Queue on the iPhone

**What to build:** Proof, on the owner's iPhone, that the new taps and gestures work in the app's web view, which only a phone can show.

**Blocked by:** 02, 03, 06

**Status:** done

**Spec stories:** 1, 2, 15, 16, 20, 23, 24, 26, 28, 30, 39, 40, 41, 43

[Spec](../spec.md) · [Mockups](../mockups.html)

Follow `docs/iphone/phone-checks.md`, and "Guiding the owner" in `docs/agents/issue-tracker.md`: one step per message. An agent prepares and guides it. Use the build from `main` once 02, 03 and 06 have merged. Ask for only one short sitting.

- [x] The build's commit has all six tickets, and automated checks pass, before the owner is asked for anything.
- [x] Latest: scrolling from a row opens nothing. Show notes opened far down the list return to the same place. The play button plays, and pulling to refresh works.
- [ ] Queue: dragging starts at once, reaches both ends of a queue longer than the screen, and never scrolls or refreshes by mistake.
- [ ] Queue: a swipe uncovers Remove, a tap elsewhere closes it, and Remove removes.
- [ ] The gear and titles are clear of the Dynamic Island or status bar.
- [ ] VoiceOver, on one queue row: each control's name makes sense, and a move from the menu is announced.
- [ ] Record the build, iOS version, what was seen, and what wasn't tried, under Comments. Leave anything untried unticked. Faults found become tickets.

## Comments

**2026-12-21, build 73.1** (TinCan 1.0, from `main` at a811c96, which has tickets 01 to 06). The iOS version wasn't asked for. The owner ended the check partway and skipped the rest, so this ticket is closed with its remaining criteria unticked.

Seen by the owner, on Latest:

- The app opened as usual after the update.
- A long scroll with each swipe starting on an episode's title opened and played nothing.
- Show notes opened from far down the list came back to the same spot.
- The play button started its episode.
- Pulling down refreshed the list.
- The title and the gear were fully visible, with nothing overlapping them.

**Not tried on a phone:**

- Everything on the Queue: dragging by the handle, reaching both ends of a long queue, scrolling at the edges, swiping to Remove, closing it with a tap elsewhere, and its title beside the gear.
- Diagonal swipes at the top of the page, which ticket 06 asked to have tried, as they could be taken for pulling to refresh.
- VoiceOver.

These have only whole-app tests and WebKit on Linux behind them, where touch scrolling is emulated.
