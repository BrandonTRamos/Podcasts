# 06: Dragging is tested by touch, and its mouse path goes

**What to build:** Reordering by press-and-hold is tested the way a finger does it, which no test does today, and the mouse's way of doing it is removed. On the phone, dragging a podcast or a favorite works exactly as before. (Spec: "Mouse-only handling" and "Dragging is driven by touch"; stories 1, 23.)

**Blocked by:** 02

**Status:** ready-for-agent

**Read first:** the spec's "Implementation Decisions" on mouse-only handling; `src/holdToDrag.ts` and `src/libraryDrag.ts`; the drag tests in the favorites and library order suites, as ticket 02 left them.

- [ ] The seven drag tests (two in favorites, five in library order) press, hold, move and let go with touch events, and assert what they asserted before
- [ ] A new test covers what only a touch can do: the system taking the touch away part way leaves the order as it was
- [ ] A new test covers a second finger joining a press: nothing is picked up
- [ ] Only then, the mouse path of press-and-hold dragging is removed, with what served only it
- [ ] What stops the long-press menu opening on a held link or picture stays: a finger's long press opens that menu too
- [ ] The style rule that applies only to a pointer that hovers is removed. Rules for a wide window stay, as the iPhone app uses them when turned on its side
- [ ] Nothing else about dragging changes: the hold time, the scroll that cancels a press, and the click swallowed after a drop
- [ ] If a touch-driven test shows the touch path doing something the mouse-driven one didn't, that is a finding about the iPhone app: it is reported in the pull request, and fixed here only if the fix is small
- [ ] `npm run check` is green
