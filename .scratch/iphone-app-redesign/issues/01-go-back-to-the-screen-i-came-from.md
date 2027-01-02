# 01: Go back to the screen I came from

**What to build:** Back always returns to the screen the Listener came from and names it. The tab they started from stays selected, Settings has a Back button, and the Settings gear shows only on the five main screens.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 1–4, 6–9

**Spec sections:** "Navigation", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Podcast page](../mockups.html#podcast) | [light](../screens/podcast-light.png) | [dark](../screens/podcast-dark.png) |
| [Settings](../mockups.html#settings) | [light](../screens/settings-light.png) | [dark](../screens/settings-dark.png) |

Start by moving navigation out of the signed-in app's main component into one place that owns the history. That component is close to the repository's file size limit, and later tickets add screens to the history. The edge swipe is ticket 02. The Back pill's look is ticket 03.

- [ ] Opening a podcast, preview, episode or Settings adds an entry to a history that starts at a tab's screen. Back removes the top entry.
- [ ] Tapping a cover on Latest and then Back returns to Latest. The tab at the root stays selected throughout, Settings included.
- [ ] Choosing any tab starts a new history there. Choosing the current tab at its root scrolls to the top, as now.
- [ ] Back names its destination: the tab, "In Progress" when that Library view is underneath, a podcast's or preview's title, "Episode", "Settings" or "Now Playing". Later tickets can add destinations such as a genre or "Top shows".
- [ ] Back from any screen opened in Now Playing, a cover included, reopens Now Playing over the screen beneath if something is still loaded.
- [ ] Opening the screen directly underneath goes back to it. Opening the podcast already on top scrolls to its top. At most ten entries are kept, dropping the oldest above the root.
- [ ] Each podcast entry keeps its own tab, search and Unplayed filter while it is in the history. Scroll positions are restored as now.
- [ ] Subscribing from a preview replaces the preview's entry. After unsubscribing, every entry about that podcast is dropped and the nearest one left shows.
- [ ] The history is saved and restored with the rest of the view. A view saved by the previous version still opens. Previews are never saved: a history holding one is restored as Search.
- [ ] The Settings gear shows on the five tab screens only, including its removal from a podcast's page.
- [ ] Whole-app tests cover going back through several levels from each tab, to and from Now Playing, repeats, the limit, unsubscribing, and restoring old and new saved views. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test's expectations stay as they are. Only the steps that reach a screen may change.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
