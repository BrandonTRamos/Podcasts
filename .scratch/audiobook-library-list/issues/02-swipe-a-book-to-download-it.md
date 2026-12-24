# 02: Swipe a book to download it

**What to build:** Swiping a book's row left uncovers one download action, chosen by the state of its download. The row's status line says how the download is going. The same action is there without a gesture.

**Blocked by:** 01 (One list of books, with a ring that plays)

**Status:** done

**Spec stories:** 33, 34, 35, 36, 37, 38, 48, 51, 52

[Spec](../spec.md) · [Interactive mockups](../mockups.html#02-downloads)

![Download states in the status line, and the action a swipe uncovers for each, in light and dark](../screens/02-downloads.png)

The second and third phones show every action at once only to compare them. One row opens at a time.

- [x] The status line shows downloading with its percentage (or the size so far, if the total is unknown), interrupted, failed, no longer on this device, and recording has changed, in the spec's order of precedence.
- [x] A swipe uncovers Download, Cancel, Resume, Try again, Download again or Delete, as the spec's table sets out. Only Delete is red.
- [x] A swipe alone does nothing, however long. The action happens on a tap of the uncovered button.
- [x] It behaves as the Queue's swipe does: one row open at a time, closing on a scroll or a touch elsewhere, and never pulling to refresh or opening the row by mistake.
- [x] A row with a complete, current copy doesn't swipe, nor does a book that can't be downloaded.
- [x] Each row also has its action as a button hidden from view until focused, and named with the book's title. VoiceOver and keyboards reach it.
- [x] A failed download is announced. Book details still gives the full reason and keeps its own controls.
- [x] Books in In Progress swipe too. The download control that ticket 01 left under the rows is gone.
- [x] Reduced motion is respected.
- [x] Whole-app tests cover every row of both spec tables, with and without the swipe, and that a podcast's download is untouched.
- [x] Matches the picture in WebKit at 320 and 393 px wide, in both themes.

## Comments

- What was stored of a recording that has since changed, when interrupted, failed or lost, says so in the status line and offers Delete. It can't be carried on with, as in Book details.
- A book that can't be downloaded still offers Cancel or Delete where something of it is on the phone, but never Resume or Try again. With nothing there, it has no action.
- The uncovered button and the one for VoiceOver and keyboards are the same button, so neither shows twice. A keyboard's focus slides the row aside to show it.
- Checked in WebKit with made-up books at 320 and 393 px, light and dark. VoiceOver and a real finger are for ticket 07.
