# 16: The player's own watch on the page being shown goes

**What to build:** `usePlayer` in `src/player.ts` holds the player's state back while the app is hidden, if only the position has moved, and catches up when it shows again (`stateWhileVisible`). To catch up, it listens for the page being shown itself. On the iPhone that listener looks redundant: the iPhone's player asks native code where it has got to whenever the page is shown, and passes on the answer, which makes the screens read the state again. If that holds, the listener goes, and the holding back while hidden stays. The iPhone app is unchanged. (Found by the review of tickets 09 to 13, and looked into by ticket 15; spec: "What goes", "States and messages that only the web's code could produce".)

**Blocked by:** None (can start immediately)

**Status:** done

**Read first:** `src/player.ts`, all of it; in `src/iphonePlayer.ts`, `set`, `heard`, `send` and `watchPage`; `src/Background.test.tsx`, "while an episode plays with the app hidden"; `src/test/ui.ts`, `setIphoneVisibility`; the spec's "Testing Decisions".

What ticket 15 found, by reading only:

- The listener came in with the web's player (`d10aa2a`, "Recover playback and app state after background suspension"). Nothing shows that the iPhone app needs it.
- The iPhone's `watchPage` calls `audio.getState()` when the page is shown, and `set` tells the listeners even when nothing has changed. So the screens read the state again, now shown, and catch up.
- `heard` passes over that answer when the player is waiting, or when a command given since is still unanswered. Then the catch-up waits for that command's answer, or, if it fails, for the state that `send` asks for in its place. Neither case is tested.
- "draws nothing of the position moving on, and catches up when shown again" passes without the listener, as the review found.

- [x] A test shows the screens catching up when the page is shown while a command is still unanswered, and passes with the listener in place. If it can't pass without the listener, the listener stays: say so in Comments and close this ticket as `wontfix`
- [x] Otherwise the listener goes. The state is still held back while the app is hidden, and "while an episode plays with the app hidden" passes as it is
- [x] Nothing else in `src/player.ts` or `src/iphonePlayer.ts` changes
- [x] The pull request states the number of tests before and after
- [x] `npm run check` is green

## Comments

**2026-12-07, implementation.** The listener went. Two tests were added to `src/Background.test.tsx`, under "shown again while a command it gave is still on its way to native code": the app is shown while the queue it gave native code has not reached it, and native code then answers it, or refuses it. The stand-in native audio gained `holdCommands` and `releaseCommands` to keep a command from reaching native code. Both tests pass with the listener and without it, and fail if the command is never released, so they show the catch-up coming from the answer (or from the state `send` asks for in place of a refused command).

What was found on the way:

- Without the listener, the catch-up waits for that answer, as ticket 15 said. On the phone, a command is answered within a moment, so nothing shows of the wait. To be sure the tests saw the answer, native code plays on after the app is shown, which the app passes over because what native code says names the earlier command. Only the answer can then bring the new position to the screen.
- In the tests, the held-back position also shows before the answer, without the listener: as the app is shown, `SignedInApp` refreshes what it watches, and the render that follows reads the state again. That is not something to rely on, so the tests assert the position that only the answer brings.
- "while an episode plays with the app hidden" passes as it is.

