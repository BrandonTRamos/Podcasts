# 04: Show the connection only when it needs me

**What to build:** With a working connection, Audiobooks starts with my books. The Audiobookshelf card shows only to connect, sign in again, retry or explain an empty library. Refresh and Disconnect are in a menu beside the title, and Disconnect asks first.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 1, 15, 39, 40, 41, 42, 43, 44, 45, 46, 47, 51

[Spec](../spec.md) · [Interactive mockups](../mockups.html#04-connection)

![Not connected, session expired, empty library, the menu, refreshing, and Disconnect asking first, in light and dark](../screens/04-connection.png)

The books under the card may still look as they do now, if ticket 01 hasn't merged. The filters and the gear's place belong to tickets 03 and 05.

- [ ] The card is absent when the connection works and there are books.
- [ ] It shows with no connection, for each connection problem, when the phone is offline and for an empty library. It has its message and at most one button: Connect, Reconnect or Retry. Cached books stay listed below it.
- [ ] A download storage problem still shows as an alert above the list, without bringing the card back.
- [ ] With a connection, More actions beside the title holds Refresh books and Disconnect Audiobookshelf. Refresh books is disabled while busy and when signing in again is needed. With no connection there is no menu.
- [ ] Under the title is "1 audiobook" or "N audiobooks", and nothing with no books. While loading or refreshing it reads "Refreshing…", announced as a status.
- [ ] Pulling down still refreshes the shelf.
- [ ] Disconnect asks first, from the menu and from Settings, in the app's existing confirmation style and with the words in the picture. Cancel changes nothing. Confirming does what Disconnect does now.
- [ ] Signing out of TinCan still disconnects without this question.
- [ ] The Settings card is otherwise unchanged.
- [ ] Whole-app tests cover each state of the card, the menu, the refresh status, and confirming and cancelling in both places. Existing tests use the new controls and prove no less.
- [ ] Matches the picture in WebKit at 320 and 393 px wide, in both themes.
