# 07: Manage the queue and downloads from the episode menu

**What to build:** From an episode's menu the Listener can take it off the queue, move it to the top, cancel or delete its download, and go to its podcast.

**Blocked by:** 01 (Go back to the screen I came from), 06 (Confirm actions with a message and undo slips)

**Status:** ready-for-agent

**Spec stories:** 31, 32, 34

**Spec sections:** "Episode menu", "Sheets, messages and Undo", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Episode menu](../mockups.html#menu) | [light](../screens/menu-light.png) | [dark](../screens/menu-dark.png) |
| [Menu of a queued, downloaded episode](../mockups.html#menu-queued) | [light](../screens/menu-queued-light.png) | [dark](../screens/menu-queued-dark.png) |
| [A confirmation](../mockups.html#confirm) | [open light](../mockups.html#confirm-light) | [open dark](../mockups.html#confirm) |

Add the shared confirmation sheet here. Later tickets use it for their own confirmations.

- [ ] A queued episode's tiles are Queued, which removes it with Undo, and Move to top, left out when it is already first.
- [ ] The download tile follows the download's state: Download, Cancel download, Delete download, or the present Resume download, Try again or Download again.
- [ ] Deleting a download from the menu asks first. Deleting the loaded episode's download stops it, as on Downloads.
- [ ] For the loaded episode, the queue tiles give way to Add, which puts it in Recently Added or takes it out.
- [ ] "Go to" the podcast opens its page, and Back returns. It is left out on that podcast's page and wherever the cover can't open the podcast.
- [ ] Mark played on the loaded episode does what it does today from the episode page.
- [ ] The confirmation for replacing a Sequential playback start uses the shared sheet and keeps its words and button order.
- [ ] Whole-app tests cover each tile in each queue and download state, confirming and cancelling a deletion, and where Go to shows. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
