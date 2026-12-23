# 01: One list of books, with a ring that plays

**What to build:** Audiobooks shows every book as a compact row in one list, the ones I am in the middle of first. The ring on a row plays or pauses that book without leaving the list, and shows how far in I am. Tapping the rest of the row opens the book paused, as now. In Progress uses the same rows.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 48, 51

[Spec](../spec.md) · [Interactive mockups](../mockups.html#01-list)

![Audiobooks as one list: nothing loaded, playing, offline, In Progress and dark](../screens/01-list.png)

Build the rows from this picture. The filters, the menu, the count under the title and the gear's new place belong to tickets 03, 04 and 05, so leave today's connection card and title row as they are. The spec's text wins over the picture.

- [ ] One list replaces Continue listening and the cover grid. Order: started and unfinished, latest listening change first; then books with no listening state, in catalog order; then finished, latest first. It reorders live. A book rewound to 0:00 counts as started.
- [ ] A row has a square cover or its readable stand-in, the title on up to two lines, the author and one status line, with hairlines between rows. The status is the time left, the duration, "Unknown duration", "Finished", "Unsupported recording" or "Not available offline", in the spec's order of precedence.
- [ ] A tick, announced as "Downloaded", comes before the status of a book with a complete, current copy on this iPhone.
- [ ] The ring plays from the saved place and stays on the list. While that book plays, the same button pauses it. Its name starts with Play or Pause, then has the title, then the time left or duration. Its touch target is at least 44 points.
- [ ] The outgoing book or episode keeps its saved place, and the **Manual queue** is unchanged, when a ring starts another book.
- [ ] Tapping the rest of a row opens the book paused in Now Playing, or opens Book details for an unsupported recording. An unsupported recording has no ring.
- [ ] A finished row shows a full ring with a tick that isn't a button. The list has no Replay. Replay in Now Playing starts from 0:00.
- [ ] Offline, the ring is disabled without a download and works with one. The row still opens either way.
- [ ] In Progress shows unfinished books as the same rows, under its Audiobooks heading, with episodes below as they are now.
- [ ] A trailing "(Unabridged)" or "[Unabridged]", in any case, is left off in rows, Downloads, the mini player and Now Playing, and from their accessible names. Book details shows the full title. "(Abridged)" stays.
- [ ] Until ticket 02, today's download control stays under each row that has something to offer, so no download action is lost. The tick replaces its Downloaded badge.
- [ ] Whole-app tests cover each of these. Tests that used Continue listening, Resume or the list's Replay use the new controls, and prove no less about places, sync and accounts. The test that resumed a book offline without a download opens the book and plays from Now Playing.
- [ ] Rows match the picture in WebKit at 320, 375 and 393 px wide, in both themes, with long titles and the mini player showing.
