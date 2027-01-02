# 15: Group Settings and give the account its own page

**What to build:** Settings becomes short grouped rows. Appearance and Audiobookshelf open sheets, OPML import is available here, and the account row opens a page for the password and signing out.

**Blocked by:** 01 (Go back to the screen I came from), 07 (Manage the queue and downloads from the episode menu)

**Status:** ready-for-agent

**Spec stories:** 153, 156–162

**Spec sections:** "Settings", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Settings](../mockups.html#settings) | [light](../screens/settings-light.png) | [dark](../screens/settings-dark.png) |
| [Account](../mockups.html#account) | [light](../screens/account-light.png) | [dark](../screens/account-dark.png) |
| [Appearance](../mockups.html#appearance) | [open light](../mockups.html#appearance-light) | [open dark](../mockups.html#appearance) |
| [Audiobookshelf](../mockups.html#audiobookshelf) | [open light](../mockups.html#audiobookshelf-light) | [open dark](../mockups.html#audiobookshelf) |
| [A confirmation](../mockups.html#confirm) | [open light](../mockups.html#confirm-light) | [open dark](../mockups.html#confirm) |

The Playback group starts with Automatically skip ads and is absent for accounts without it. Ticket 16 adds the other playback settings. Share the OPML import with Library.

- [ ] Back, the large title and grouped rows. The mini player stays.
- [ ] The account row shows the email's initial, the email and "TinCan account", or that alone when the email isn't known. It opens the account page, an entry in the history.
- [ ] The account page has Change password, with the present form and messages, and Sign out. Without a usable session only Sign out is offered.
- [ ] Sign out asks first: "Signing out removes your downloads and preferences from this iPhone. Your library stays in your account." Failure shows as now.
- [ ] Automatically skip ads keeps its full explanation for eligible accounts.
- [ ] Appearance shows the current choice and opens the three choices with the present hint.
- [ ] Audiobookshelf shows Connected, Not connected or that it needs attention, and opens every present control and message. Disconnecting confirms in the shared sheet.
- [ ] Import OPML file shows the same busy state and results here as in Library.
- [ ] Copy playback log keeps its hint and the fallback for copying by hand, and confirms with a message.
- [ ] Common steps for reaching a setting and signing out are in the shared test helpers.
- [ ] Whole-app tests cover each row, the account page with and without a session, and confirming and cancelling sign out. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
