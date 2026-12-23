# 01: Liquid Glass navigation bar

**What to build:** Let a Listener see artwork colors move beneath the floating iPhone tab bar while scrolling. Keep the five destinations and the selected tab easy to recognize. Establish the shared glass finish and soften the bottom fade so that the list remains visible behind the controls.

**Blocked by:** None (can start immediately)

**Status:** done

Use the [spec](../spec.md) and the revised [light](../light.html) and [dark](../dark.html) mockups. Compare the [light screenshot](../light.png) and [dark screenshot](../dark.png) for the tab bar only. Keep the current mini player appearance until ticket 02.

- [x] In both themes, bright and dark artwork tint the bar as the list scrolls. Underlying words blur away. A fine edge and soft shadow distinguish the bar on blank screens.
- [x] Library, Latest, Queue, Downloads and Search retain their order, accessible names and tap targets. The selected pill stays distinct, follows navigation and respects reduced motion.
- [x] Switching appearance keeps labels and icons readable without changing the selected destination.
- [x] On narrow and standard iPhone widths, check the bar alone and with the existing mini player. The home indicator stays clear, the last row scrolls fully above the controls and gaps allow scrolling.
- [x] Run the existing full-app navigation and transition tests with fake iPhone services. Cover any gaps by selecting tabs and checking the visible destination and accessible selection. Verify translucency and spacing visually against both references.

## Comments

In dark mode, both bars use `rgb(22 34 53 / 39%)` in place of the [mockup](../dark.html)’s `rgba(16,29,46,.27)` to keep light labels readable over bright artwork. In Chromium, the reviewer measured label contrast rising from 3.27:1 to 3.85:1 over white and from 3.70:1 to 4.32:1 over cream. The slightly stronger outer shadow (`#0004` instead of `#0003`) helps define the edges against plain backgrounds.
