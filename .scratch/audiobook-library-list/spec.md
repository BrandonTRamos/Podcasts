# TinCan audiobook list in Library

Status: ready-for-agent

Vocabulary: see `CONTEXT.md` (**Listener**, **Library**, **Listening state**, **Listening change**). "Audiobooks" is the Library segment. "In Progress" is the segment beside it.

[Mockups](mockups.html), light, dark and with a row swiped

![The audiobook list in light, with a row swiped left, and in dark](mockups.png)

The mockups set the layout. This text decides behavior, and wins where the two differ. Their books are stand-ins. Use the app's existing colors, type, spacing and icons.

This replaces the "cover grid" and the audiobook "Continue listening" section in the [audiobooks spec](../tincan-audiobooks/spec.md). The rest of that spec stands.

## Problem Statement

Audiobooks opens on a large Audiobookshelf card. Its two buttons, Refresh books and Disconnect Audiobookshelf, are ones I almost never need, and they push my books down the screen. Settings has the same card.

Below it, Continue listening fits a cover, a title broken over two lines, a Resume button and a separate Download button into one card. The rest of the books sit in boxes inside a box, two to a row, and some covers have black bars at their sides. I see about three books before the mini player covers the rest.

When I scroll a little, the Settings gear covers the In Progress segment.

## Solution

Audiobooks becomes one compact list, with the books I am in the middle of first. Each row has a small cover, title, author, time left and a play button whose ring shows how far in I am. Tapping the ring plays. Tapping the rest of the row opens the book paused, as now.

Four filters over the list narrow it to books not started, downloaded or finished. Swiping a row left uncovers Download.

The Audiobookshelf card shows only when it needs me: to connect, to sign in again or to retry. Refresh and Disconnect move to a menu beside the title. The gear shares the title's line and scrolls away with it.

## User Stories

### Finding a book

1. As a Listener, I want my books at the top of Audiobooks, so that I don't scroll past connection controls to reach them.
2. As a Listener, I want each book on one compact row, so that I see more of them at once.
3. As a Listener, I want the book I listened to last at the top, so that I can carry on without searching.
4. As a Listener, I want my other unfinished books next, most recent first, so that I can switch between them.
5. As a Listener, I want books I haven't started after those, so that I can pick the next one.
6. As a Listener, I want finished books last, so that they stay out of the way.
7. As a Listener, I want to see each book's cover, title and author, so that I recognize it.
8. As a Listener, I want to see how long a book is before I start it, so that I can choose one that fits.
9. As a Listener, I want to see how much is left of a book I have started, so that I know what remains.
10. As a Listener, I want a long title to wrap within its row, so that I can tell similar books apart.
11. As a Listener, I want "(Unabridged)" left off titles in lists and players, so that the title itself has the room.
12. As a Listener, I want the full title in Book details, so that I can still check which edition I have.
13. As a Listener, I want covers without black bars, so that small covers are readable.
14. As a Listener, I want a readable stand-in when a cover is missing, so that the row still makes sense.
15. As a Listener, I want to see how many audiobooks I have, as I do for podcasts, so that I know the list is complete.

### Filtering

16. As a Listener, I want to see only books I haven't started, so that I can choose what to hear next.
17. As a Listener, I want to see only downloaded books, so that I know what I can play on a flight.
18. As a Listener, I want to see only finished books, so that I can find one to hear again.
19. As a Listener, I want my filter kept while I visit another screen, so that I return to the same list.
20. As a Listener, I want an empty filter to say so, so that I don't think my books are gone.
21. As a Listener, I want every filter reachable on a narrow phone, so that none is cut off for good.

### Playing

22. As a Listener, I want to play a book from its row in one tap, so that resuming is quick.
23. As a Listener, I want to stay on the list when I do that, so that I can keep browsing.
24. As a Listener, I want the same button to pause the book that is playing, so that the list matches the mini player.
25. As a Listener, I want the ring to show my progress, so that I can compare books at a glance.
26. As a Listener, I want tapping the rest of a row to open the book paused at my place, so that I decide when audio starts.
27. As a Listener, I want a finished book to show a tick that isn't a button, so that a stray tap doesn't restart a long book.
28. As a Listener, I want to replay a finished book from Now Playing, so that hearing it again is a deliberate choice.
29. As a Listener, I want books that can't play offline marked as such, so that I don't tap and wait.
30. As a Listener, I want downloaded books to stay playable offline, so that a download is worth having.
31. As a Listener, I want an unsupported recording to say so and open its details, so that I know why it has no play button.

### Downloading

32. As a Listener, I want a tick on books stored on this iPhone, so that I know which I can take with me.
33. As a Listener, I want to swipe a row left and tap Download, so that downloading doesn't need a button on every row.
34. As a Listener, I want to see a download's progress in its row, so that I know when it is ready.
35. As a Listener, I want to swipe a downloading book and cancel it, so that I can change my mind.
36. As a Listener, I want an interrupted or failed download to say so and offer to try again, so that I am not left guessing.
37. As a Listener, I want a swipe alone to do nothing, so that I can't start or cancel a download by accident.
38. As a Listener using VoiceOver, I want the same download actions without a gesture, so that I can use everything on the list.

### Connection

39. As a Listener with no connection, I want the card with its Connect button, so that I know how to start.
40. As a Listener whose session expired, I want the card to say so and offer Reconnect, so that I can fix it there.
41. As a Listener whose server is unreachable, I want the card to say so and offer Retry while my cached books stay listed, so that I can still see my places.
42. As a Listener with an empty library, I want to be told to add a book and refresh, so that I know what to do.
43. As a Listener whose connection works, I want no card, so that the screen is about my books.
44. As a Listener, I want to refresh by pulling down or from the menu, so that new books appear.
45. As a Listener, I want to see that a refresh is running, so that I know the tap worked.
46. As a Listener, I want to be asked before disconnecting, so that I don't lose downloaded books to a stray tap.
47. As a Listener, I want Audiobookshelf's controls to stay in Settings too, so that they are where I would look for them.

### The rest of Library

48. As a Listener, I want books in In Progress to use the same rows, so that a book looks the same in both places.
49. As a Listener, I want the gear on the title's line, so that the list starts higher.
50. As a Listener, I want the gear to scroll away with the title in Library, so that it never covers a segment.
51. As a Listener, I want the list readable and usable in light and dark, so that it follows my appearance setting.
52. As a Listener who reduces motion, I want swiped rows to respect that, so that the list stays comfortable.

## Implementation Decisions

### The list

- Replace the connection card, Continue listening and the cover grid in Audiobooks with one list. No region called Continue listening remains there. That term belongs to a podcast's page.
- Order: started and unfinished, latest listening change first. Then supported and unsupported books with no listening state, in catalog order. Then finished, latest listening change first. The order stays live, as In Progress is now.
- "Started" means the book has a listening state that isn't finished. A book rewound to 0:00 still counts as started.
- A row holds a square cover, the title (up to two lines, then an ellipsis), the author, and one status line. Hairlines divide rows. There is no card behind each one.
- The status line shows the first of these that applies:

  | State | Text |
  | --- | --- |
  | Unsupported | Unsupported recording |
  | Downloading | Downloading, with the percentage, or the size so far if the total is unknown |
  | Download interrupted, failed or lost | Download interrupted / Download failed / Download no longer on this device |
  | Downloaded copy no longer matches the catalog | Recording has changed |
  | Offline and not downloaded | Not available offline |
  | Finished | Finished |
  | Started | Time left, such as "58 min left" |
  | Not started | Duration, or "Unknown duration" |

- A tick comes before the status line when a complete, current copy is on this device. It is announced as "Downloaded".
- A failed download is announced as an alert. The full reason stays in Book details.
- In Progress uses the same rows, swipe included, in place of its book grid. It has no filters. Its Audiobooks and Episodes headings stay.

### Playing from a row

- The row's main button opens the book paused in Now Playing, as tapping a cover does now. For an unsupported recording it opens Book details.
- The ring is a separate button. It plays from the saved place and stays on the list, unlike today's Resume, which opens Now Playing. While that book plays, it pauses. This needs a way to start a book without opening Now Playing. Everything else about switching to a book stays as it is, including saving the outgoing item's place.
- Its name follows the episode play button: "Play" or "Pause", the title, then the time left or duration.
- The ring's arc is the share of the recording heard. It is empty for a book not started, or of unknown length.
- The ring is disabled when the phone is offline and the book isn't downloaded, matching episodes. The row still opens.
- A finished book shows a full ring with a tick. It is not a button. Replay is in Now Playing, and the Replay button on the list goes.
- An unsupported recording has no ring.

### Swiping to download

- Reuse the Queue's row swipe: one row open at a time, nothing happens until the uncovered button is tapped, and scrolling or touching elsewhere closes it.
- One action is uncovered, set by the download's state:

  | Download | Action |
  | --- | --- |
  | None | Download |
  | Downloading | Cancel |
  | Interrupted | Resume |
  | Failed | Try again |
  | Lost | Download again |
  | Copy no longer matches the catalog | Delete |

- A row does not swipe when it has no action: a complete current copy, or a book that can't be downloaded. Deleting a good copy stays in Downloads.
- Each row also carries that action as a button hidden from view until focused, named with the book's title. VoiceOver and keyboards reach it without the swipe. Nothing depends on a gesture. Book details keeps its download controls too.

### Filters

- All, Not started, Downloaded and Finished, one on at a time, All at first. Reuse the behavior of the quick filters over Latest: a row of toggle buttons in a named group that scrolls sideways when it doesn't fit.
- Draw the selected one in the softer fill of the mockup. Latest's navy fill would stack a second navy pill under the segments.
- Not started: supported books with no listening state. Downloaded: a complete, current copy on this device. Finished: marked finished. Unsupported recordings show only under All.
- The app holds the choice, so it outlasts a visit to another screen. A fresh launch starts at All.
- Hide the filters when there are no books. An empty filter gets one line: "No books left to start.", "No downloaded books." or "No finished books."

### Connection

- In Audiobooks, show the connection card only when there is no connection, there is a problem (the phone being offline included), or the library is empty. It holds the message and at most one button: Connect, Reconnect or Retry. A download storage problem still shows as an alert above the list, without the card.
- With a connection, the title row gets the More actions menu that Podcasts has, holding Refresh books and Disconnect Audiobookshelf. Refresh books is disabled while busy, and when signing in again is needed. Without a connection there is no menu.
- Under the title, show "1 audiobook" or "N audiobooks", as Podcasts does. While loading or refreshing, that line reads "Refreshing…" and is announced as a status.
- Pull to refresh already refreshes the shelf here. Keep it.
- Disconnect asks first, here and in Settings, in the app's existing confirmation style. It says that downloaded audiobooks are removed from this iPhone and saved places are kept.
- The Settings card is otherwise unchanged.

### Title row and gear

- In all three Library segments, the title row starts on the gear's line, as on Latest and Queue, and its buttons keep clear of the gear.
- In Library the gear scrolls away with the title. On other screens it stays put.
- Notices at the top of the screen keep their place beside the gear, with the title row after them.

### Titles and covers

- Drop a trailing "(Unabridged)" or "[Unabridged]", in any letter case, wherever the app's screens show a book's title: rows, Downloads, the mini player and Now Playing. Accessible names match what is shown. Book details shows the full title. The catalog, book identity and lock screen keep the original. "(Abridged)" always stays.
- Trim black bars natively, where covers are fetched and cached, so every screen and the lock screen get the same picture. Trim only bars that are uniformly near black, run the full length of both opposite edges and are of about equal width. Leave the picture alone if trimming would remove more than half of it.
- Pass through unchanged any data that can't be decoded. Covers cached by earlier builds must also show trimmed, without reconnecting.
- In rows and the mini player, a cover that isn't square fills the square and is cropped from the bottom, since titles are usually at the top. Now Playing shows the whole trimmed cover, uncropped.

### Unchanged

- No changes to the catalog, listening state, sync, downloads storage or the backend. ADRs 1 to 5 stand.

## Testing Decisions

Test what the Listener sees and operates: text, names, roles, order, and what the native player is asked to do. Don't assert class names, ring geometry or component structure.

Two existing seams cover this. Add no new ones.

1. **The whole app**, through Testing Library with the fake iPhone services and fake native bridge. This is the main seam. Prior art: the audiobook, quick filter, queue swipe and downloads tests.
   - Order across started, not started and finished books, and after a listening change.
   - Each filter, its empty message, and the choice surviving a visit to another tab.
   - Playing from the ring stays on the list and starts at the saved place. The same button then pauses. Tapping the row opens the book paused.
   - A finished row has no play button, and Replay works from Now Playing.
   - Offline: the ring is disabled without a download and works with one.
   - Every row of the status and swipe action tables. A swipe alone does nothing. The action also works without a swipe.
   - The card shows for each connection problem and is absent when all is well. The menu refreshes. Disconnect does nothing until confirmed.
   - Titles are shortened in rows and players and full in Book details.
   - In Progress shows the same rows.
2. **The Swift audiobook tests**, with their controlled HTTP replies. Use generated pictures: side bars, top and bottom bars, a dark cover without bars, one-sided bars, an almost black picture, undecodable data, and a barred cover already in the cache.

Existing audiobook tests use Continue listening, Resume, the list's Replay and the card's Refresh and Disconnect. Move them to the new controls and keep what they prove about places, sync and accounts. One resumes a book offline without a download from the shelf. It should open the book and play from Now Playing instead.

**By eye**, in WebKit at 320, 375 and 393 px wide, light and dark, with and without the mini player: long titles, the fourth filter reachable, the gear clear of the segments at every scroll position, and the last row clear of the bars. Then on the iPhone: swiping, scrolling, VoiceOver, and real covers with bars.

## Out of Scope

- A cover grid, shelves by status, or a choice between layouts.
- Sorting options, search within audiobooks, or series and author grouping.
- Redesigning Podcasts, episode rows, Downloads, Now Playing or the Settings card, beyond the titles, covers and confirmation above.
- Making the gear scroll away on other screens.
- Changing titles or cover files in Audiobookshelf.
- Deleting a good download from the list.

## Further Notes

- The black bars are most likely part of the cover files: the grid already fills a square with each picture, so bars added by the layout would not show. Confirm with one real cover before writing the trimming.
- This repo is public. Use generated covers and made-up books in tests, mockups and screenshots, never the owner's library.
- The list, filters, swipe and title row can be built without the cover trimming, which needs a native build. That makes it a natural separate ticket.
