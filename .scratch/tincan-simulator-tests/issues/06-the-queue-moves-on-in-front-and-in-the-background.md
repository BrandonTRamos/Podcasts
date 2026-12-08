# 06: The queue moves on, in front and in the background

**What to build:** In the simulator, a short episode ends and the next in the queue starts by itself. The screens then show the first as played and out of the queue, which they learn from the listening changes that native code stored. A second flow does the same with the app in the background, and reads the result on return: native code moved on without JavaScript, as ADR 2 requires. (Spec: flows 5 and 6; stories 14, 15, 16.)

**Blocked by:** 05

**Status:** ready-for-agent

**Read first:** ADR 2; ticket 05's pull request and the simulator note; `docs/iphone/listening-changes.md`, all of it: the queue in native code, how it moves on, which ends count, and how stored changes reach the backend; in `docs/iphone/native-audio.md`, "Measured in an iOS 27.0 simulator": the player moved on with another app in front, and the next item was ready seconds before the first ended; in `docs/iphone/capacitor-and-swift.md`, why no event is sent in the background; the client tests of the queue and of listening, which are each flow's model.

A passing flow 6 says that the code path works. A simulator does not suspend an app as a phone does, so it says nothing of a locked phone. The note must say so.

- [ ] A named library with at least three short episodes, so that a queue can move on inside a test
- [ ] Flow 5: the flow queues a second episode behind a first and plays the first. When it ends, the second is shown playing, with no tap. The first is shown as played, and is no longer in the queue
- [ ] Flow 6: the same start. The flow sends the app to the background before the first episode ends, and brings it back after. On return the second is shown playing, or as played if it has ended too, and the first is shown as played and out of the queue
- [ ] Flow 6 may wait by the clock while the app is in the background, for the first tone's length and a margin, as there is nothing to read then. It is the only fixed wait, and the flow says why where it waits
- [ ] After each flow, quitting and opening the app shows the same: what was stored reached the stand-in backend, and not only the page
- [ ] The simulator note says what flow 6 does and doesn't prove
- [ ] A flow that fails because the app is wrong is a finding: its cause is fixed or reported in the pull request, and the flow is not weakened
- [ ] `npm run check` is green, and every iPhone job passes

## Comments
