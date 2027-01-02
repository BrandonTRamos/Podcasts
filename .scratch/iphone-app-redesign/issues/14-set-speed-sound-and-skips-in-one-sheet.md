# 14: Set speed, sound and skips in one sheet

**What to build:** Tapping Speed in Now Playing opens a sheet over the player with presets, fine steps, the time saved, Voice Boost, Smart Speed and the skip lengths.

**Blocked by:** 05 (Open an episode's menu in a bottom sheet)

**Status:** ready-for-agent

**Spec stories:** 139–145

**Spec sections:** "Speed, sound and skips", in the [spec](../spec.md), which decides behavior where it and a mockup differ. Read "How to read them" and "Where the app differs from the prototype" there too.

**Mockups to build to.** Try each state in the prototype before starting.

| State | Light | Dark |
| --- | --- | --- |
| [Speed](../mockups.html#speed) | [light](../screens/speed-light.png) | [dark](../screens/speed-dark.png) |
| [Skip lengths](../mockups.html#skips) | [light](../screens/skips-light.png) | [dark](../screens/skips-dark.png) |

Build the speed and skip sheets apart from Now Playing, so that Settings can open the same ones in ticket 16. This comes before Settings for that reason.

- [ ] Speed opens a sheet in place of the drawer, and the cover keeps its size.
- [ ] The value shows two decimals between − and +, which step by 0.05 within the present range and repeat while held. To assistive technology it is one adjustable control.
- [ ] Beneath it: "Saves 12 min on this episode", "Adds 5 min to this episode" or "Normal speed", from the time left. It is left out with no known length.
- [ ] Presets 1×, 1.25×, 1.5×, 1.75× and 2× set the speed, and the matching one is marked.
- [ ] Voice Boost and Smart Speed keep their hints and are absent for audiobooks. Audiobooks and podcasts keep separate speeds.
- [ ] Skip back and Skip forward rows open one sheet with both sets of the present choices. Done returns to where it came from. Holding a skip button opens the same sheet.
- [ ] The foot shows speed without trailing zeros ("1.25×", "1.5×") and keeps its effects mark and full accessible name.
- [ ] The native output picker hides while either sheet is open, covered by a WebKit layout check.
- [ ] Whole-app tests cover presets, steps at both limits, time saved and added, effects, and skips from both ways in. Existing tests may change how they reach a control, and what they prove isn't weakened.
- [ ] Compared side by side with the mockups in WebKit at 390 × 844 and 320 × 568, in light and dark, with long titles. Nothing is cut off and the page doesn't scroll sideways.
