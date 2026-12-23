# 01: Liquid Glass navigation bar

**What to build:** Let a Listener see artwork colors move beneath the floating iPhone tab bar while scrolling. Keep the five destinations and the selected tab easy to recognize. Establish the shared glass finish and soften the bottom fade so that the list remains visible behind the controls.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Use the [spec](../spec.md) and the revised [light](../light.html) and [dark](../dark.html) mockups. Compare the [light screenshot](../light.png) and [dark screenshot](../dark.png) for the tab bar only. Keep the current mini player appearance until ticket 02.

- [ ] In both themes, bright and dark artwork tint the bar as the list scrolls. Underlying words blur away. A fine edge and soft shadow distinguish the bar on blank screens.
- [ ] Library, Latest, Queue, Downloads and Search retain their order, accessible names and tap targets. The selected pill stays distinct, follows navigation and respects reduced motion.
- [ ] Switching appearance keeps labels and icons readable without changing the selected destination.
- [ ] On narrow and standard iPhone widths, check the bar alone and with the existing mini player. The home indicator stays clear, the last row scrolls fully above the controls and gaps allow scrolling.
- [ ] Run the existing full-app navigation and transition tests with fake iPhone services. Cover any gaps by selecting tabs and checking the visible destination and accessible selection. Verify translucency and spacing visually against both references.
