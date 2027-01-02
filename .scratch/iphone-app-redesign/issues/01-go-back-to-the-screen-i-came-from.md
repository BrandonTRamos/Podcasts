# 01: Go back to the screen I came from

**What to build:** Back always returns to the screen the Listener came from and names it. The tab they started from stays selected, Settings has a Back button, and the Settings gear shows only on the five main screens.

**Blocked by:** None (can start immediately)

**Status:** done

**Spec stories:** 1–4, 6–9

**Spec sections:** "Navigation", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |
| [Settings](../mockups.html#settings) | [light](../screens/settings-light.png) | [dark](../screens/settings-dark.png) |

Start by moving navigation out of the signed-in app's main component into one place that owns the history. That component is close to the repository's file size limit, and later tickets add screens to the history. The edge swipe is ticket 02. The Back pill's look is ticket 03.

- [x] Opening a podcast, preview, episode or Settings adds an entry to a history that starts at a tab's screen. Back removes the top entry.
- [x] Tapping a cover on Latest and then Back returns to Latest. The tab at the root stays selected throughout, Settings included.
- [x] Choosing any tab starts a new history there. Choosing the current tab at its root scrolls to the top, as now.
- [x] Back names its destination: the tab, "In Progress" when that Library view is underneath, a podcast's or preview's title, "Episode", "Settings" or "Now Playing". Later tickets can add destinations such as a genre or "Top shows".
- [x] Back from any screen opened in Now Playing, a cover included, reopens Now Playing over the screen beneath if something is still loaded.
- [x] Opening the screen directly underneath goes back to it. Opening the podcast already on top scrolls to its top. At most ten entries are kept, dropping the oldest above the root.
- [x] Each podcast entry keeps its own tab, search and Unplayed filter while it is in the history. Scroll positions are restored as now.
- [x] Subscribing from a preview replaces the preview's entry. After unsubscribing, every entry about that podcast is dropped and the nearest one left shows.
- [x] The history is saved and restored with the rest of the view. A view saved by the previous version still opens. Previews are never saved: a history holding one is restored as Search.
- [x] The Settings gear shows on the five tab screens only, including its removal from a podcast's page.
- [x] Whole-app tests cover going back through several levels from each tab, to and from Now Playing, repeats, the limit, unsubscribing, and restoring old and new saved views. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [x] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [x] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.

## Comments

- The limit of ten entries counts the tab's screen at the root.
- The repeat rules apply from Now Playing too. Opening the podcast already on top, or the screen directly underneath, shows that screen and keeps its own way back. Reopening the episode already on top from Now Playing still leads back to Now Playing, as before.
- Opening the screen directly underneath shows it even when Back would have reopened Now Playing. Unsubscribing likewise shows the nearest entry left.
- With nothing loaded, Back names the screen beneath.
- Settings saved by the previous version had no tab, so it is restored over Latest.
- A podcast entry's search and Unplayed filter are saved with the history, along with its tab.
- Existing tests that asserted the old destinations (Library from any cover, no tab selected on Settings, the gear on a podcast's page) now assert the new ones.
