import { type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent, useEffect, useRef } from 'react'

export interface Point {
  x: number
  y: number
}

/** What a drag tells its owner, as it goes. */
export interface DragHandlers {
  /** The hold was long enough, or the finger moved far enough: the drag starts on the element pressed. */
  start(id: string, element: HTMLElement, point: Point): void
  move(point: Point): void
  /** The finger lifted, or the system took the touch away (`dropped` false). */
  end(dropped: boolean): void
}

/** How long a press must last to pick something up. */
export const HOLD_MS = 400
/** How far a finger may stray in a press before it counts as moving: scrolling, swiping, or without a hold, dragging. */
export const SLOP_PX = 8

/** How many drags, presses that can only become one, and swipes are under way: other gestures, such as pulling to refresh, leave the finger to them. */
let dragsUnderway = 0

/** Whether something is being dragged or swiped, or a handle pressed, anywhere on the page. */
export const dragUnderway = () => dragsUnderway > 0

/** Takes the finger for a drag or swipe. Call what this returns, once, to give it back. */
export function claimFinger(): () => void {
  dragsUnderway++
  return () => void dragsUnderway--
}

/**
 * Press and hold to pick something up, then drag it. A press that moves first
 * is left to scroll the page, and a short one to click. Once picked up, the
 * page stops scrolling under the finger, and the click that would follow
 * letting go is swallowed.
 *
 * With `hold` false, for a handle that has no other use for movement, moving
 * starts the drag at once instead, and only a press that doesn't move is left
 * to click. Such a handle needs `touch-action: none`, so that it never scrolls
 * the page. With `cancelWhenHidden`, the app going out of sight ends a drag as
 * a touch the system takes away does.
 *
 * Returns the props to spread on each draggable element, given its ID.
 */
export function usePressToDrag(handlers: DragHandlers, { hold = true, cancelWhenHidden = false } = {}) {
  const latest = useRef(handlers)
  const dragging = useRef(false)
  const cancelPending = useRef<(() => void) | null>(null)

  useEffect(() => {
    latest.current = handlers
  })

  useEffect(() => {
    // Always there, and never passive: iOS decides at the touch's start whether
    // its moves can be stopped from scrolling the page.
    const holdPage = (event: TouchEvent) => {
      if (dragging.current) event.preventDefault()
    }
    window.addEventListener('touchmove', holdPage, { passive: false })
    return () => {
      window.removeEventListener('touchmove', holdPage)
      cancelPending.current?.()
    }
  }, [])

  function press(id: string, element: HTMLElement, from: Point) {
    cancelPending.current?.()
    let at = from
    let release: (() => void) | null = null

    const pointOf = (event: TouchEvent): Point | null => {
      const touch = event.touches[0] ?? event.changedTouches[0]
      return touch ? { x: touch.clientX, y: touch.clientY } : null
    }

    const onMove = (event: TouchEvent) => {
      const point = pointOf(event)
      if (!point) return
      at = point
      if (!dragging.current) {
        if (Math.hypot(point.x - from.x, point.y - from.y) <= SLOP_PX) return
        if (hold) return stop()
        if (event.cancelable) event.preventDefault()
        begin(from)
      }
      latest.current.move(point)
    }
    const onEnd = (event: TouchEvent) => {
      if (dragging.current) {
        // A touch let go here would otherwise click what it was held on.
        if (event.cancelable) event.preventDefault()
        swallowNextClick()
        finish(true)
      } else stop()
    }
    const onCancel = () => (dragging.current ? finish(false) : stop())
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onCancel()
    }
    // A first finger coming down means this one's end was never heard, as when what it was on left the page.
    const onNewTouch = (event: TouchEvent) => {
      if (event.touches.length === 1) onCancel()
    }

    function claim() {
      release ??= claimFinger()
    }
    function begin(point: Point) {
      dragging.current = true
      claim()
      window.removeEventListener('scroll', stop, true)
      navigator.vibrate?.(10)
      latest.current.start(id, element, point)
    }

    const timer = hold ? window.setTimeout(() => begin(at), HOLD_MS) : undefined

    function stop() {
      window.clearTimeout(timer)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onCancel)
      window.removeEventListener('blur', onCancel)
      window.removeEventListener('scroll', stop, true)
      window.removeEventListener('touchstart', onNewTouch, true)
      document.removeEventListener('visibilitychange', onVisibility)
      release?.()
      release = null
      cancelPending.current = null
    }
    function finish(dropped: boolean) {
      stop()
      dragging.current = false
      latest.current.end(dropped)
    }

    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', onCancel)
    window.addEventListener('blur', onCancel)
    window.addEventListener('touchstart', onNewTouch, true)
    if (cancelWhenHidden) document.addEventListener('visibilitychange', onVisibility)
    // The page scrolling while held means the press was a scroll.
    if (hold) window.addEventListener('scroll', stop, true)
    else claim()
    cancelPending.current = onCancel
  }

  return (id: string) => ({
    onTouchStart(event: ReactTouchEvent<HTMLElement>) {
      if (event.touches.length !== 1) return cancelPending.current?.()
      const touch = event.touches[0]
      press(id, event.currentTarget, { x: touch.clientX, y: touch.clientY })
    },
    // A long press would otherwise open the browser's menu for the link or image.
    onContextMenu(event: ReactMouseEvent<HTMLElement>) {
      event.preventDefault()
    },
  })
}

/**
 * Swallows a click that still follows letting go of a drop, should stopping
 * the touch's end not have stopped it.
 */
function swallowNextClick() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('click', swallow, { capture: true, once: true })
  window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0)
}
