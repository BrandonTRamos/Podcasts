import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react'
import { fingerClaimed, type Point, SLOP_PX } from './finger'

/** How long a press must last to count as held. */
export const LONG_PRESS_MS = 500
/** How long after letting go of a hold its click may still arrive: a touch's follows its release by a little. */
const LATE_CLICK_MS = 600

/**
 * Press and hold a button, or a list's row, to do something other than click
 * it. A press that moves is no hold, as it may be a scroll. Once held, the
 * click that letting go would send is swallowed wherever it lands, so it can't
 * press whatever the hold has put under the finger. A right click, or the
 * long-press menu a browser offers, holds it at once.
 *
 * `canHold` says whether a press on this part of it counts, for a row with
 * controls of its own.
 *
 * Returns the props to spread on the button or row.
 */
export function useLongPress(onHold: () => void, canHold: (target: Element) => boolean = () => true) {
  const latest = useRef(onHold)
  const timer = useRef<number | undefined>(undefined)
  /** The press under way has already been held. */
  const held = useRef(false)
  /** A finger or button is down, so letting go may still send a click. */
  const down = useRef(false)
  const from = useRef<Point>({ x: 0, y: 0 })

  useEffect(() => {
    latest.current = onHold
  })
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const cancel = () => window.clearTimeout(timer.current)
  const end = () => {
    cancel()
    down.current = false
    held.current = false
  }

  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      end()
      down.current = true
      if (event.button > 0 || !canHold(event.target as Element)) return
      from.current = { x: event.clientX, y: event.clientY }
      timer.current = window.setTimeout(() => {
        // Another gesture, such as a swipe, has the finger.
        if (fingerClaimed()) return
        held.current = true
        swallowReleaseClick()
        navigator.vibrate?.(10)
        latest.current()
      }, LONG_PRESS_MS)
    },
    onPointerMove({ clientX, clientY }: ReactPointerEvent<HTMLElement>) {
      if (Math.hypot(clientX - from.current.x, clientY - from.current.y) > SLOP_PX) cancel()
    },
    onPointerUp: end,
    onPointerLeave: end,
    onPointerCancel: end,
    onContextMenu(event: ReactMouseEvent<HTMLElement>) {
      if (!canHold(event.target as Element)) return
      event.preventDefault()
      cancel()
      if (fingerClaimed()) return
      // A browser that opens its menu on a long touch may do so after the timer has held it.
      if (held.current) return
      if (down.current) {
        held.current = true
        swallowReleaseClick()
      }
      latest.current()
    },
  }
}

/**
 * Swallows the click a held press sends when let go, which lands wherever the
 * finger then is. Not every release sends one, and the next press is another's.
 */
function swallowReleaseClick() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  const stop = () => {
    window.removeEventListener('click', swallow, true)
    window.removeEventListener('pointerdown', stop, true)
  }
  const released = () => {
    window.removeEventListener('pointerup', released, true)
    window.removeEventListener('pointercancel', released, true)
    window.setTimeout(stop, LATE_CLICK_MS)
  }
  window.addEventListener('click', swallow, { capture: true, once: true })
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('pointerup', released, true)
  window.addEventListener('pointercancel', released, true)
}
