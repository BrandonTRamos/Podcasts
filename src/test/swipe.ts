import { act, fireEvent } from '@testing-library/react'

// One finger on something, as the browser tells of it.

const START = { x: 250, y: 200 }
export const point = (dx: number, dy: number) => ({ clientX: START.x + dx, clientY: START.y + dy })
export const down = (on: Element) => fireEvent.touchStart(on, { touches: [point(0, 0)], changedTouches: [point(0, 0)] })
/** Gives whether the browser is left to scroll. */
export const move = (on: Element, dx: number, dy = 0) =>
  fireEvent.touchMove(on, { touches: [point(dx, dy)], changedTouches: [point(dx, dy)] })

/** Lifts the finger; the browser then clicks, if nothing stops it and the finger never went far. */
export async function up(on: Element, dx = 0, dy = 0) {
  const clicks = fireEvent.touchEnd(on, { touches: [], changedTouches: [point(dx, dy)] })
  if (clicks && Math.hypot(dx, dy) <= 10) fireEvent.click(on)
  await act(async () => {})
  return clicks
}

export async function tap(on: Element) {
  fireEvent.pointerDown(on)
  down(on)
  return up(on)
}

/** Swipes by this much, a step at a time, and lets go. */
export async function swipe(on: Element, dx: number, dy = 0) {
  down(on)
  for (let step = 1; step <= 10; step++) move(on, (dx * step) / 10, (dy * step) / 10)
  await up(on, dx, dy)
}

/** One finger that comes down at `x`, `y`, as at the screen's left edge. Moves are from there. */
export function fingerAt(x = 10, y = START.y) {
  const at = (dx = 0, dy = 0) => ({ clientX: x + dx, clientY: y + dy })
  const held = (dx = 0, dy = 0) => ({ touches: [at(dx, dy)], changedTouches: [at(dx, dy)] })
  const press = (on: Element) => {
    fireEvent.pointerDown(on, { button: 0, ...at() })
    fireEvent.touchStart(on, held())
  }
  /** Gives whether the browser is left to scroll. */
  const drag = (on: Element, dx: number, dy = 0) => fireEvent.touchMove(on, held(dx, dy))
  const lift = async (on: Element, dx = 0, dy = 0) => {
    fireEvent.pointerUp(on, at(dx, dy))
    const clicks = fireEvent.touchEnd(on, { touches: [], changedTouches: [at(dx, dy)] })
    if (clicks && Math.hypot(dx, dy) <= 10) fireEvent.click(on)
    await act(async () => {})
    return clicks
  }
  return {
    at,
    down: press,
    move: drag,
    up: lift,
    async swipe(on: Element, dx: number, dy = 0) {
      press(on)
      for (let step = 1; step <= 10; step++) drag(on, (dx * step) / 10, (dy * step) / 10)
      await lift(on, dx, dy)
    },
  }
}
