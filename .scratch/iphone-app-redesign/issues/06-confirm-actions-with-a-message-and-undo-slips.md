# 06: Confirm actions with a message and undo slips

**What to build:** A short message confirms actions whose result isn't obvious, and Undo takes back marking an episode played or unplayed and removing one from the queue.

**Blocked by:** 05 (Open an episode's menu in a bottom sheet)

**Status:** ready-for-agent

**Spec stories:** 12, 13, 20

**Spec sections:** "Sheets, messages and Undo", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Message with Undo](../mockups.html#undo) | [light](../screens/undo-light.png) | [dark](../screens/undo-dark.png) |

Put the actions on an episode (queue, unqueue, mark played) in one shared place first, so that the menu, swipes and later buttons all get the same message and Undo.

- [ ] Messages appear briefly above the bars, one at a time, and are announced politely. They never cover Undo Skip, which keeps its place and behavior.
- [ ] Queueing, adding to Recently Added, starting a download, favoriting and subscribing each show a message. Failures stay where they are shown today.
- [ ] Undo is offered for about five seconds after Mark played, Mark unplayed and removing from the queue, by swipe or from the handle's menu.
- [ ] Undo writes a new Listening change that puts back only the fields that action changed, so ADR 1 holds. Mark unplayed's reset position comes back too. An episode returns to its former place in the queue.
- [ ] An episode that has changed again since, here or elsewhere, or has started playing, is left alone. The backend accepting the action itself doesn't count as a later change.
- [ ] One Undo can cover several episodes, ready for the bulk actions in tickets 21 and 23.
- [ ] Undo lives in memory and ends when the app is hidden or the Listener signs out. It waits while it has focus. After an action from a keyboard or assistive technology it stays until dismissed or replaced.
- [ ] Whole-app tests cover each message, each Undo, expiry, and Undo after a later change here and elsewhere. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
