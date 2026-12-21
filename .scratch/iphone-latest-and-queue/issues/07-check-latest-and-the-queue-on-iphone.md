# 07: Check Latest and the Queue on the iPhone

**What to build:** Proof, on the owner's iPhone, that the new taps and gestures work in the app's web view, which only a phone can show.

**Blocked by:** 02, 03, 06

**Status:** ready-for-human

**Spec stories:** 1, 2, 15, 16, 20, 23, 24, 26, 28, 30, 39, 40, 41, 43

[Spec](../spec.md) · [Mockups](../mockups.html)

Follow `docs/iphone/phone-checks.md`, and "Guiding the owner" in `docs/agents/issue-tracker.md`: one step per message. An agent prepares and guides it. Use the build from `main` once 02, 03 and 06 have merged. Ask for only one short sitting.

- [ ] The build's commit has all six tickets, and automated checks pass, before the owner is asked for anything.
- [ ] Latest: scrolling from a row opens nothing. Show notes opened far down the list return to the same place. The play button plays, and pulling to refresh works.
- [ ] Queue: dragging starts at once, reaches both ends of a queue longer than the screen, and never scrolls or refreshes by mistake.
- [ ] Queue: a swipe uncovers Remove, a tap elsewhere closes it, and Remove removes.
- [ ] The gear and titles are clear of the Dynamic Island or status bar.
- [ ] VoiceOver, on one queue row: each control's name makes sense, and a move from the menu is announced.
- [ ] Record the build, iOS version, what was seen, and what wasn't tried, under Comments. Leave anything untried unticked. Faults found become tickets.
