export interface Point {
  x: number
  y: number
}

/** How far a finger may stray in a press before it counts as moving: scrolling, swiping, or without a hold, dragging. */
export const SLOP_PX = 8

/** How many gestures have the finger: drags, presses that can only become one, and swipes. */
let claims = 0

/** Whether a gesture has the finger, anywhere on the page. Others, such as pulling to refresh, then leave it alone. */
export const fingerClaimed = () => claims > 0

/** Takes the finger for a gesture. Call what this returns, once, to give it back. */
export function claimFinger(): () => void {
  claims++
  return () => void claims--
}

let ahead: ((event: TouchEvent) => void) | null = null

/**
 * Gives one gesture, swiping back from the left edge, first say over where a
 * finger goes, whichever hears of it first. `decide` may hear a movement twice.
 * Call what this returns to end that.
 */
export function decideAhead(decide: (event: TouchEvent) => void): () => void {
  ahead = decide
  return () => {
    if (ahead === decide) ahead = null
  }
}

/** Whether another gesture has the finger for this movement, once the one with first say has decided. */
export function fingerClaimedAhead(event: TouchEvent): boolean {
  ahead?.(event)
  return fingerClaimed()
}
