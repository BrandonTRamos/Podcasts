# 02: Liquid Glass mini player

**What to build:** Give the Listener a mini player that matches the tab bar from ticket 01. Let scrolling artwork tint both surfaces while the loaded item and playback controls remain clear and usable.

**Blocked by:** [01: Liquid Glass navigation bar](01-liquid-glass-navigation-bar.md)

**Status:** ready-for-agent

Use the [spec](../spec.md) and the revised [light](../light.html) and [dark](../dark.html) mockups. Compare both bars together with the [light screenshot](../light.png) and [dark screenshot](../dark.png). Preserve the app’s existing controls and behavior.

- [ ] In both appearances the mini player shares the tab bar’s glass finish, edge highlights and soft shadow. Scrolling changes the background tint while the player artwork, title and controls stay sharp.
- [ ] With nothing loaded, only the tab bar appears. Loading an item shows the mini player above it. Changing tabs or appearance preserves the loaded item and playback state.
- [ ] Play and pause work from the list. Opening Now Playing hides both bars. Returning restores the bars and the Listener’s place in the list.
- [ ] On narrow and standard iPhone widths, scroll bright and dark covers and text beneath both bars. Check label contrast, tap targets, scrolling through gaps, home indicator clearance and access to the last row.
- [ ] Run the full-app playback and return-to-place tests with fake iPhone services. Add coverage for missing user-visible behavior only. Compare both appearances visually against the references.
