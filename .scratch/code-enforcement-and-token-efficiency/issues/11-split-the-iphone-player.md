# 11: Split the iPhone player

**What to build:** The client's iPhone player hands whole concerns, such as taking changes from native code, to modules of their own. Listeners notice nothing.

**Blocked by:** 03, 05

**Status:** done

**Spec stories:** 34, 37

[Spec](../spec.md)

- [x] It keeps its present exports, and sends and expects the same bridge messages in the same order.
- [x] Each new module covers one concern and can be read alone. No import cycle appears.
- [x] Existing client tests pass unedited.
- [x] It fits in 800 lines with room to grow, and its entry in the size list is gone.

## Comments

`src/iphonePlayer.ts` went from 839 lines to 598. Three concerns have modules of their own, which the player makes:

| Module | Lines | Concern |
| --- | --- | --- |
| `src/iphoneStoredChanges.ts` | 255 | Takes the changes stored on the phone, gives them to the app and removes them. Keeps each podcast's place in sequential playback |
| `src/iphoneQueueSync.ts` | 75 | When native code is given the queue |
| `src/iphoneCommands.ts` | 63 | Names each command, and tells which reports are older than the last one |

- Joining native audio, showing its reports and the controls stay in the player: they share its state.
- No test was edited or added. The client, backend and builds tests pass, and lint finds no import cycle.
- The iPhone documents that named moved code now name its new file.
