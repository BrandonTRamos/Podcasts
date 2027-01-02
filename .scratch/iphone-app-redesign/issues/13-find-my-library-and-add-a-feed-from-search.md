# 13: Find my Library and add a feed from Search

**What to build:** Typing in Search shows matching podcasts and episodes from the Listener's Library at once, even offline. Submitting searches the directory, and pasting a feed URL adds that feed.

**Blocked by:** 08 (Swipe an episode to queue it or mark it played), 12 (Browse ranked top shows and genre tiles)

**Status:** ready-for-agent

**Spec stories:** 56–62, 22

**Spec sections:** "Search", "Swipe actions", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Search results](../mockups.html#search-results) | [light](../screens/search-results-light.png) | [dark](../screens/search-results-dark.png) |
| [A pasted feed URL](../mockups.html#search-feed) | [light](../screens/search-feed-light.png) | [dark](../screens/search-feed-dark.png) |

Share the feed subscription messages with Library's add form. Put the check for feed URLs where directory searches are sent, so that no path around it exists.

- [ ] One field reads "Podcasts, episodes or a feed URL" and has a clear button that brings browsing back. The keyboard's search key submits, and a submit button remains for assistive technology.
- [ ] As the Listener types, with the existing word matching and no network, "In your library" lists up to five subscribed podcasts matching by title or author.
- [ ] "Episodes in your library" lists up to five episodes matching by title, newest first, each once, from the latest episodes, In Progress, the queue and downloads. They use the shared row with its menu, swipe and Ad-free marker.
- [ ] Submitting searches the directory and lists results under "Podcasts", without those already listed. Editing the words hides stale directory results.
- [ ] Offline or when the directory fails, Library results stay and the present message replaces directory results. "No podcasts found" shows only when all are empty.
- [ ] Text containing `://` in any case, or one word shaped like a host followed by a path, is treated as a feed URL. Its only result is "Add this feed", and submitting does the same.
- [ ] Adding uses the existing subscription flow, messages and errors, and opens the podcast once added.
- [ ] Such text is never sent to the directory, even when malformed. The row shows only its host, or nothing of it when no host can be read. It isn't logged or stored outside that flow.
- [ ] The repository's notes on search describe local results and feed URLs.
- [ ] Whole-app tests cover local results offline, submitting, stale results, and that no URL-like text reaches the directory. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] The Ad-free marker test gains the same check for this new place. Its existing expectations stay as they are.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
