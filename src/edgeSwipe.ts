import { type RefObject, useLayoutEffect, useRef } from 'react'
import { claimFinger, decideAhead, fingerClaimed, type Point, SLOP_PX } from './finger'
import { animates } from './motion'
import { overlayIsOpen } from './openPanels'

/** How near the screen's left edge a finger must come down. */
const EDGE_PX = 20
/** How far right the finger must go for letting go to go back. */
const BACK_PX = 70
/** How much of the finger's travel the screen follows. */
const FOLLOW = 0.6
/** How long the screen takes to settle back: `--dur-base`, as in `edge-swipe.css`. */
const SETTLE_MS = 240

/** One finger that came down at the left edge. */
interface Gesture {
  from: Point
  on: Element
  across: number
  /** Whether the screen moves with it. */
  moves: boolean
  /** Gives the finger back to other gestures, once this has taken it. */
  release: (() => void) | null
}

const LOST = ['touchmove', 'touchend', 'touchcancel']

const shifted = (by: number) => `translate3d(${by}px, 0, 0)`

/**
 * Swiping right from the left edge of the screen goes back, as the Back
 * button of the screen in `stage` does. The screen follows the finger and
 * settles back if let go early or interrupted. With less motion asked for it
 * stays still. It takes the finger from other gestures, and leaves them one
 * that sets off another way or that a drag already has. Without `onBack`, or
 * under an open menu, dialog or sheet, it does nothing.
 */
export function useEdgeSwipe(stage: RefObject<HTMLElement | null>, onBack: (() => void) | undefined) {
  const latest = useRef(onBack)
  useLayoutEffect(() => {
    latest.current = onBack
  })
  const enabled = onBack !== undefined

  useLayoutEffect(() => {
    const element = stage.current
    if (!enabled || !element) return
    let gesture: Gesture | null = null
    let settling: number | undefined

    // At rest nothing is left on it: a transform would pin the screen's fixed dialogs to it.
    const rest = () => {
      window.clearTimeout(settling)
      element.style.removeProperty('transform')
      delete element.dataset.edgeSwipe
    }
    const settle = () => {
      element.dataset.edgeSwipe = 'settling'
      element.style.transform = shifted(0)
      settling = window.setTimeout(rest, SETTLE_MS)
    }

    /** Ends the gesture, giving what it was. */
    const finish = () => {
      const was = gesture
      gesture = null
      if (!was) return null
      for (const type of LOST) was.on.removeEventListener(type, onLost)
      was.release?.()
      return was
    }
    const cancel = () => {
      const was = finish()
      if (was?.release && was.moves) settle()
    }

    // A menu closes as the press that comes before its touch goes down the page.
    let pressedOver = false
    const onPress = (event: PointerEvent) => {
      pressedOver = event.clientX <= EDGE_PX && overlayIsOpen()
    }

    const onStart = (event: TouchEvent) => {
      // The end of the last one may have gone unheard.
      cancel()
      const over = pressedOver
      pressedOver = false
      const { target } = event
      if (over || event.touches.length !== 1 || !(target instanceof Element)) return
      const { clientX: x, clientY: y } = event.touches[0]
      // Below a short screen the finger is on the page around it.
      if (x > EDGE_PX || !(element.contains(target) || target.contains(element)) || overlayIsOpen()) return
      gesture = { from: { x, y }, on: target, across: 0, moves: false, release: null }
    }

    // Never passive: iOS decides at the touch's start whether its moves can be stopped from scrolling the page.
    const onMove = (event: TouchEvent) => {
      if (!gesture) return
      if (event.touches.length !== 1) return cancel()
      if (gesture.release && overlayIsOpen()) return cancel()
      const across = event.touches[0].clientX - gesture.from.x
      const down = event.touches[0].clientY - gesture.from.y
      if (!gesture.release) {
        if (Math.hypot(across, down) <= SLOP_PX) return
        // Something else, such as a scroll or a pull to refresh, or a drag that has the finger already.
        if (across <= Math.abs(down) || fingerClaimed() || overlayIsOpen()) return cancel()
        gesture.release = claimFinger()
        gesture.moves = animates()
        // Off the page, what the finger came down on tells only itself of the touch.
        for (const type of LOST) gesture.on.addEventListener(type, onLost, { passive: false })
        if (gesture.moves) {
          rest()
          // A screen still sliding in would hold against the finger.
          for (const animation of element.getAnimations?.() ?? []) animation.finish()
          element.dataset.edgeSwipe = 'moving'
        }
      }
      if (event.cancelable) event.preventDefault()
      gesture.across = Math.max(0, across)
      if (gesture.moves) element.style.transform = shifted(gesture.across * FOLLOW)
    }

    const onEnd = (event: TouchEvent) => {
      if (!gesture?.release) return cancel()
      if (event.cancelable) event.preventDefault()
      if (gesture.across <= BACK_PX || overlayIsOpen()) return cancel()
      finish()
      rest()
      latest.current?.()
    }

    // Heard here only once the element has left the page.
    function onLost(event: Event) {
      if ((event.currentTarget as Element).isConnected) return
      if (event.type === 'touchmove') onMove(event as TouchEvent)
      else if (event.type === 'touchend') onEnd(event as TouchEvent)
      else cancel()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') cancel()
    }

    // Ahead of everything else that hears the finger, such as pulling to refresh.
    const stopAhead = decideAhead(onMove)
    window.addEventListener('pointerdown', onPress, { capture: true, passive: true })
    window.addEventListener('touchstart', onStart, { capture: true, passive: true })
    window.addEventListener('touchmove', onMove, { capture: true, passive: false })
    window.addEventListener('touchend', onEnd, { capture: true, passive: false })
    window.addEventListener('touchcancel', cancel, true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopAhead()
      finish()
      rest()
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('touchstart', onStart, true)
      window.removeEventListener('touchmove', onMove, true)
      window.removeEventListener('touchend', onEnd, true)
      window.removeEventListener('touchcancel', cancel, true)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [stage, enabled])
}
