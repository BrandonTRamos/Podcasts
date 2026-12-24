# Liquid Glass tab bar and mini player on iPhone

Status: ready-for-agent

## Problem Statement

TinCan’s floating tab bar looks almost solid, and the opaque mini player hides the artwork beneath it. The first glass mockup looked too similar to the current app. As a Listener, I want to see the colors change as I scroll while still being able to read the controls and tell which tab is selected.

## Solution

Give the five-tab bar and the mini player above it a shared translucent finish. Let blurred artwork color show through both surfaces. Use a fine highlight along the edges, a soft shadow, and a distinct sliding selection. Keep TinCan’s navy and cream palette in both appearances.

Use these revised, more translucent designs as the visual targets. Open each interactive mockup locally in its starting appearance and scroll Latest episodes to see the effect.

| [Light mockup](light.html) | [Dark mockup](dark.html) |
| --- | --- |
| ![Light mode with navy labels and translucent controls over artwork](light.png) | ![Dark mode with cream selection and translucent controls over artwork](dark.png) |

## User Stories

1. As a Listener, I want to see artwork colors through the tab bar so that the bar feels like it floats above the list.
2. As a Listener, I want those colors to move with the list so that the glass reflects what is underneath.
3. As a Listener, I want underlying text blurred so that it does not compete with tab labels.
4. As a Listener, I want a defined edge against a plain background so that I can still see the bar on an empty screen.
5. As a Listener, I want dark labels in light mode so that I can read them over pale artwork.
6. As a Listener, I want light controls in dark mode so that I can distinguish them against navy and dark covers.
7. As a Listener, I want the selected tab to stand out over bright and muted artwork so that I always know where I am.
8. As a Listener, I want the selection to follow my taps so that I can track a change of section.
9. As a Listener, I want Library, Latest, Queue, Downloads and Search in their familiar order so that I can navigate by habit.
10. As a Listener, I want the mini player to match the bar so that the two controls feel like part of the same app.
11. As a Listener, I want sharp artwork, title and playback controls in the mini player so that I can recognize and control the loaded item.
12. As a Listener, I want to pause or resume from the list so that I can keep browsing.
13. As a Listener, I want to open Now Playing without the floating bars covering its controls so that I can use the full player.
14. As a Listener, I want just the tab bar when nothing is loaded so that the list has more room.
15. As a Listener, I want to scroll the last row clear of both bars so that I can reach its actions.
16. As a Listener, I want comfortable spacing above the home indicator so that switching tabs does not interfere with system gestures.
17. As a Listener, I want both bars to follow my appearance preference so that switching themes keeps the controls readable.
18. As a Listener who reduces motion, I want TinCan to respect that preference so that selection changes remain comfortable.

## Implementation Decisions

- Adjust the existing iPhone client’s shared bottom bars, theme colors and selected-tab treatment. Keep the current navigation, playback and appearance state. No native navigation replacement, service changes or stored data changes are needed.
- Let scrolling content reach the glass. The current fade becomes opaque behind the controls. Soften it so that moving artwork remains visible through both bars, including when the tab bar appears alone.
- Apply blur and tint to the background only. Keep foreground icons, labels, player artwork and controls crisp. Use theme-specific translucent fills, subtle edge reflections and softer shadows. Keep the selected pill distinct without making the entire bar opaque.
- Preserve existing tab order, accessible names, hit areas, selection semantics, safe-area insets, scrolling clearance, motion preferences and visibility rules. Leave gaps between floating controls available for scrolling.
- Use the mockups for the appearance of the bottom controls only. The shipping app determines behavior, content, sizing constraints and which controls appear.

## Testing Decisions

- Use the existing full-app client tests with fake iPhone services. Exercise navigation, playback and return to the previous screen through visible controls. Follow the existing playback, transitions and return-to-place coverage. Reuse passing scenarios and add coverage only for missing behavior.
- Check selection and destination after tab changes, play and pause, opening and closing Now Playing, and the presence of the bars with and without a loaded item. Assert what the Listener can see and operate. Avoid assertions about style names, blur radii or internal state.
- Verify the rendered iPhone UI against both references at narrow and standard widths. Scroll bright and dark artwork, text and blank space under each surface. Color should visibly follow the content without making underlying words legible or obscuring the selected tab, title or controls.
- Check both appearances with and without the mini player. Verify the final row can scroll fully above the controls, all five tabs remain reachable above the home indicator, and reduced motion still works. Use visual inspection for compositing and safe-area behavior that the simulated DOM cannot show.

## Out of Scope

Redesigning episode rows, filters, settings or Now Playing. Changing navigation, playback, tab order or gestures. Adding a glass preference, new animation or desktop client.

## Further Notes

The mockups use sample episodes. Their gear switches appearance for comparison and their tabs demonstrate selection only. These shortcuts are confined to the prototypes. The earlier, more opaque drafts are superseded.

## Comments

2026-12-24: The owner asked for the tab bar to look like the one in their Wellbeing app. For the tab bar only, that replaces the mockups above:

- The glass is clear, not blurred, and bends what is under its edge (`src/glassRim.ts`). Story 3 no longer holds for the tabs.
- The tabs show larger icons and no words. Each keeps its accessible name.
- The selection is a tinted lens, in TinCan's colors and not Wellbeing's green.
- The fade behind the bars is gone.

The mini player keeps its blurred glass, as it has words to read. Wellbeing's dragging between tabs was not brought over.
