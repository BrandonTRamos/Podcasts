# 10: Split the signed-in app

**What to build:** The signed-in app hands whole concerns to modules of their own, so an agent changing one doesn't read the rest. Listeners notice nothing.

**Blocked by:** 03, 05

**Status:** done

**Spec stories:** 34, 37

[Spec](../spec.md)

- [x] It keeps its present exports.
- [x] Each new module covers one concern and can be read alone. No import cycle appears.
- [x] Existing client tests pass unedited.
- [x] It fits in 800 lines with room to grow, and its entry in the size list is gone.

## Comments

`src/SignedInApp.tsx` went from 972 lines to 623. It still exports only `SignedInApp`. What moved:

| Module | Concern | Lines |
| --- | --- | --- |
| `src/screens.ts` | Which screens there are, the tab each belongs to, and keeping them for a launch that follows | 149 |
| `src/useScreenChange.ts` | How a new screen takes the place of the last: its transition, and where it was left | 67 |
| `src/sequentialPlayback.ts` | Starting from a chosen episode, and the saved place in a podcast's order | 186 |
| `src/lastEpisode.ts` | The last launch's episode, ready to play | 40 |
| `src/useCurrentListening.ts` | Keeping listening state in step with other devices | 60 |

`hasStrings`, which two of them use, went to `src/localCopy.ts`. The hooks are called where their code stood, so effects still run in the same order. Choosing which screen to draw stays in the app: it needs nearly everything the app holds.
