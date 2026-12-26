# 02: Open an episode's menu by touch and hold, and from its page

**What to build:** Touching and holding an episode's row opens its menu, so the row needs no visible button. The episode's page has a menu button anyone can see.

**Blocked by:** 01 (Play every episode from the ring, on rows without boxes)

**Status:** done

**Spec stories:** 17–22

**Spec sections:** "Episode menu", in the [spec](../spec.md), which decides behavior where it and a mockup differ.

**Mockups to build to.** Open them before starting. The "Proposed" phones are the target.

| Screen | Light | Dark |
| --- | --- | --- |
| [Episode menu](../mockups.html#menu) | [light](../screens/menu-light.png) | [dark](../screens/menu-dark.png) |
| [Episode page](../mockups.html#episode) | [light](../screens/episode-light.png) | [dark](../screens/episode-dark.png) |

The button on the episode's page and the hidden one in each row must land with the gesture, so that the menu is never harder to reach than it is meant to be.

- [x] Holding anywhere on a row but its controls opens the existing menu, with the same actions, order and conditions, including Play from here and Play Original.
- [x] Letting go after a hold neither opens show notes nor plays. A press that moves scrolls and opens no menu. iOS's text selection and callout don't appear.
- [x] Each row keeps its menu button and its name, out of sight until it has focus. VoiceOver and the keyboard can use it, and focus returns to it.
- [x] The episode's page shows the same menu at the end of its top row, without View show notes. A preview's episodes have none.
- [x] The Queue's handle menu and the Library's hold to drag work as before.
- [x] The menu's last action can be scrolled clear of the bars, even on the last row.
- [x] Whole-app tests cover the hold, the moved press, the release, the hidden button, and each action from the episode's page.
- [x] The existing Ad-free tests, and the marker test from ticket 01 once it is in, pass unedited. If one fails, fix the change and not the test.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles and the mini player showing. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- **A row's title counts as the row**, so holding it opens the menu. The ring, the plus and a download's actions don't.
- **The shared long press now also stops once the finger strays 8px**, as dragging does. This applies to Now Playing's skip buttons too. A new press is never swallowed as an earlier hold's release.
- **Focus goes back to the menu's button** when Escape or an action closes any menu that had the focus in it.
- **The episode's page keeps the settings gear** after the menu, as every page does. The mockup leaves it out.
- **For the phone check**: that iOS selects no text and shows no callout is set in the styles, and only a phone can show it.
