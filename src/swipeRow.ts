import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { claimFinger, fingerClaimedAhead, type Point, SLOP_PX } from './finger'

/** A row swiped aside: following the finger, or let go and left open. */
export interface SwipedRow {
  id: string
  phase: 'moving' | 'open'
}

/** One finger on the list, from its touch to its lift. */
interface Gesture {
  from: Point
  /** The row it could swipe, until it moves some other way. */
  row: HTMLElement | null
  /** How far that row was open already. */
  base: number
  uncovered: number
  /** Whether letting go must not click. */
  quiet: boolean
  /** Gives the finger back to other gestures, once this has taken it. */
  release: (() => void) | null
}

/**
 * Swipe a row in a list left to uncover something `width` pixels wide behind
 * its right side, which stays open when let go past half of that. Rows carry
 * `data-swipe`, their ID, and while one moves, its `--swipe` says how far, so
 * that it follows the finger without React rendering. What is uncovered is
 * marked `data-uncovered`. Touches on a `data-swipe-ignore` are left alone.
 *
 * One row is open at a time. A touch or click anywhere else closes it and does
 * no more, as do the page scrolling, the app going out of sight, and `list`
 * changing: whatever tells one state of the list from another. `close` is for
 * a tap on what is uncovered, where that leaves the row in the list.
 */
export function useSwipeRow(
  container: RefObject<HTMLElement | null>,
  width: number,
  list: string,
): { swiped: SwipedRow | null; close: () => void } {
  const [swiped, setSwiped] = useState<SwipedRow | null>(null)
  /** As `swiped`, for the listeners below, which outlast a render. */
  const current = useRef<SwipedRow | null>(null)
  const gesture = useRef<Gesture | null>(null)
  const [listBefore, setListBefore] = useState(list)
  if (list !== listBefore) {
    setListBefore(list)
    setSwiped(null)
  }

  const set = useCallback((next: SwipedRow | null) => {
    current.current = next
    setSwiped(next)
  }, [])

  /**
   * Closes the open row, if there is one, for something other than the finger.
   * A finger already down on the page then does no more: it neither moves a
   * row nor clicks. One moving a row keeps it, so the page doesn't scroll.
   */
  const close = useCallback(() => {
    if (!current.current) return
    set(null)
    if (gesture.current && !gesture.current.release) Object.assign(gesture.current, { row: null, quiet: true })
  }, [set])

  useLayoutEffect(close, [close, list])

  useEffect(() => {
    const within = (target: EventTarget | null, selector: string) =>
      target instanceof Element ? target.closest<HTMLElement>(selector) : null

    function finish() {
      gesture.current?.release?.()
      gesture.current = null
    }

    const onStart = (event: TouchEvent) => {
      // The end of the last one goes unheard if what it was on has left the page.
      finish()
      const open = current.current
      if (event.touches.length !== 1) return set(null)
      const { target } = event
      const found = within(target, '[data-swipe]')
      const row = found && container.current?.contains(found) && !within(target, '[data-swipe-ignore]') ? found : null
      const own = open !== null && row?.dataset.swipe === open.id
      if (open && !own) set(null)
      gesture.current = {
        from: { x: event.touches[0].clientX, y: event.touches[0].clientY },
        row,
        base: own ? width : 0,
        uncovered: 0,
        quiet: open !== null && !within(target, '[data-uncovered]'),
        release: null,
      }
    }

    // Never passive: iOS decides at the touch's start whether its moves can be stopped from scrolling the page.
    const onMove = (event: TouchEvent) => {
      const now = gesture.current
      if (!now?.row) return
      const { row, from, base } = now
      const across = event.touches[0].clientX - from.x
      const down = event.touches[0].clientY - from.y
      if (!now.release) {
        if (Math.hypot(across, down) <= SLOP_PX) return
        if (Math.abs(across) <= Math.abs(down) || (across > 0 && base === 0) || fingerClaimedAhead(event)) {
          // Something else, such as a scroll or another gesture.
          now.row = null
          if (base > 0) now.quiet = true
          return set(null)
        }
        now.quiet = true
        now.release = claimFinger()
        set({ id: row.dataset.swipe!, phase: 'moving' })
      }
      if (event.cancelable) event.preventDefault()
      now.uncovered = Math.max(0, Math.min(width, base - across))
      row.style.setProperty('--swipe', `${-now.uncovered}px`)
    }

    const onEnd = (event: TouchEvent) => {
      if (!gesture.current) return
      const { quiet, release, uncovered } = gesture.current
      if (quiet && event.cancelable) event.preventDefault()
      const now = current.current
      if (release) {
        // Closed meanwhile, it stays so.
        if (now) set(uncovered > width / 2 ? { ...now, phase: 'open' } : null)
      } else if (quiet) set(null)
      finish()
    }

    const onCancel = () => {
      finish()
      set(null)
    }

    // A click that no touch came before, as VoiceOver or a mouse makes.
    const onClick = (event: MouseEvent) => {
      if (!current.current || within(event.target, '[data-uncovered]')) return
      event.preventDefault()
      event.stopPropagation()
      set(null)
    }
    // Not of a row still moving: the page may tell late of a scroll that the touch stopped.
    const onScroll = () => {
      if (current.current?.phase === 'open') close()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') close()
    }

    // Ahead of everything else that hears the finger, such as pulling to refresh.
    window.addEventListener('touchstart', onStart, { capture: true, passive: true })
    window.addEventListener('touchmove', onMove, { capture: true, passive: false })
    window.addEventListener('touchend', onEnd, { capture: true, passive: false })
    window.addEventListener('touchcancel', onCancel, true)
    window.addEventListener('click', onClick, true)
    window.addEventListener('scroll', onScroll, true)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      finish()
      window.removeEventListener('touchstart', onStart, true)
      window.removeEventListener('touchmove', onMove, true)
      window.removeEventListener('touchend', onEnd, true)
      window.removeEventListener('touchcancel', onCancel, true)
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [container, width, set, close])

  return { swiped, close }
}
