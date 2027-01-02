# 16: Change playback settings from Settings

**What to build:** Speed, skip lengths, Voice Boost and Smart Speed can be set in Settings with nothing playing. They are the same settings as in Now Playing.

**Blocked by:** 14 (Set speed, sound and skips in one sheet), 15 (Group Settings and give the account its own page)

**Status:** ready-for-agent

**Spec stories:** 154, 155

**Spec sections:** "Settings", "Speed, sound and skips", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Settings](../mockups.html#settings) | [light](../screens/settings-light.png) | [dark](../screens/settings-dark.png) |
| [Speed](../mockups.html#speed) | [light](../screens/speed-light.png) | [dark](../screens/speed-dark.png) |
| [Skip lengths](../mockups.html#skips) | [light](../screens/skips-light.png) | [dark](../screens/skips-dark.png) |

The player's main file is close to the repository's file size limit, so keep the podcast settings apart from it.

- [ ] The Playback group has Speed, Skip back and forward, Voice Boost and Smart Speed, above Automatically skip ads.
- [ ] Speed and skips open the sheets from ticket 14. The time saved is left out with nothing loaded.
- [ ] A change in either place shows in the other and lasts across launches.
- [ ] These are always the podcast settings. While an audiobook is loaded, changing them leaves the book alone, and the next episode uses them.
- [ ] A podcast speed chosen during a book reaches native code as soon as no book is loaded, with no change to Swift or the bridge.
- [ ] The player exposes the podcast speed whichever item is loaded, for ticket 22.
- [ ] Whole-app tests cover each setting with nothing loaded, with an episode loaded and with a book loaded. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
