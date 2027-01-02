import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { claimFinger, type Point, SLOP_PX } from './finger'

/** How far a sheet must come down for letting go to close it. */
export const SHEET_PULL_PX = 100

/** Controls that take a drag for themselves. */
const OWN_DRAG = 'input, textarea, select, [role="slider"], [contenteditable="true"]'

/** Whether anything between `target` and `sheet` is scrolled away from its top. */
function scrolled(target: Element, sheet: HTMLElement) {
  for (let at: Element | null = target; at; at = at.parentElement) {
    if (at.scrollTop > 0) return true
    if (at === sheet) break
  }
  return false
}

/**
 * Pulling `sheet` down with one finger moves it with the finger, and letting
 * go far enough down calls `onPull`. Let go sooner, or interrupted, it settles
 * back. A sheet scrolled down scrolls instead: only a pull that starts with it
 * at its top moves it. While `enabled` is false the finger moves nothing.
 *
 * `layer` is what holds the sheet and dims the screen behind, which no drag
 * on it scrolls.
 */
export function usePullSheet(
  layer: RefObject<HTMLElement | null>,
  sheet: RefObject<HTMLElement | null>,
  active: boolean,
  enabled: boolean,
  onPull: () => void,
) {
  const latest = useRef({ enabled, onPull })
  useLayoutEffect(() => {
    latest.current = { enabled, onPull }
  })

  useEffect(() => {
    const around = layer.current
    const panel = sheet.current
    if (!active || !around || !panel) return
    let touch: { from: Point; distance: number; release: (() => void) | null } | null = null

    const follow = (distance: number | null) => {
      if (distance === null) {
        delete panel.dataset.pulled
        panel.style.removeProperty('--sheet-pull')
      } else {
        panel.dataset.pulled = 'true'
        panel.style.setProperty('--sheet-pull', `${distance}px`)
      }
    }
    const finish = () => {
      if (touch?.release) {
        touch.release()
        follow(null)
      }
      touch = null
    }

    const onStart = (event: TouchEvent) => {
      finish()
      const target = event.target
      if (event.touches.length !== 1 || !(target instanceof Element) || !panel.contains(target)) return
      if (target.closest(OWN_DRAG) || scrolled(target, panel)) return
      touch = { from: { x: event.touches[0].clientX, y: event.touches[0].clientY }, distance: 0, release: null }
    }

    // Never passive: iOS decides at the touch's start whether its moves can be stopped from scrolling.
    const onMove = (event: TouchEvent) => {
      const stop = () => event.cancelable && event.preventDefault()
      if (!touch) {
        if (!panel.contains(event.target as Node)) stop()
        return
      }
      if (event.touches.length !== 1) return finish()
      const across = event.touches[0].clientX - touch.from.x
      const down = event.touches[0].clientY - touch.from.y
      if (!touch.release) {
        // Held from the first move down, or iOS takes the gesture for a scroll.
        if (down > 0 && down >= Math.abs(across)) stop()
        if (Math.hypot(across, down) <= SLOP_PX) return
        if (down <= Math.abs(across)) {
          touch = null
          return
        }
        touch.release = claimFinger()
      }
      stop()
      touch.distance = Math.max(0, down)
      if (latest.current.enabled) follow(touch.distance)
    }

    const onEnd = (event: TouchEvent) => {
      if (!touch?.release) {
        touch = null
        return
      }
      if (event.cancelable) event.preventDefault()
      const far = touch.distance >= SHEET_PULL_PX
      finish()
      if (far && latest.current.enabled) latest.current.onPull()
    }

    around.addEventListener('touchstart', onStart, { passive: true })
    around.addEventListener('touchmove', onMove, { passive: false })
    around.addEventListener('touchend', onEnd, { passive: false })
    around.addEventListener('touchcancel', finish)
    return () => {
      finish()
      around.removeEventListener('touchstart', onStart)
      around.removeEventListener('touchmove', onMove)
      around.removeEventListener('touchend', onEnd)
      around.removeEventListener('touchcancel', finish)
    }
  }, [layer, sheet, active])
}
