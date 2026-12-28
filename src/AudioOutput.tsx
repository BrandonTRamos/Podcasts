import { useLayoutEffect, useRef } from 'react'
import type { Services } from './services'
import type { Theme } from './theme'

/** iOS draws both the output name and the tappable route picker over this space. */
export function AudioOutput({ place, theme }: { place: Services['placeAudioOutput']; theme: Theme }) {
  const slot = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const element = slot.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const stage = element.closest('.screen-stage')
    const notices = element.closest('.app-shell')?.querySelector('.notices')
    const viewport = window.visualViewport
    let frame = 0
    let shown: { x: number; y: number; width: number; height: number } | undefined
    function hide() {
      if (!shown) return
      shown = undefined
      place({ visible: false })
    }
    const update = () => {
      frame = 0
      const { left, top, right, height } = element.getBoundingClientRect()
      const x = Math.max(0, left - (viewport?.offsetLeft ?? 0))
      const y = top - (viewport?.offsetTop ?? 0)
      const width = right - (viewport?.offsetLeft ?? 0) - x
      // Wait for the sheet to settle. Never leave a native hit target over a dialog or a scrolled-away row.
      if (document.visibilityState === 'hidden' || stage?.getAnimations?.().length || height === 0 || width < height ||
          y < 0 || x + width > (viewport?.width ?? innerWidth) || y + height > (viewport?.height ?? innerHeight)) {
        return hide()
      }
      const scale = viewport?.scale ?? 1
      const next = { x: x * scale, y: y * scale, width: width * scale, height: height * scale }
      if (shown && shown.x === next.x && shown.y === next.y && shown.width === next.width && shown.height === next.height) return
      shown = next
      place({ visible: true, ...next, theme })
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const sizes = new ResizeObserver(schedule)
    sizes.observe(element)
    if (notices) sizes.observe(notices)
    const listeners = new AbortController()
    const options = { signal: listeners.signal, passive: true }
    window.addEventListener('scroll', schedule, { ...options, capture: true })
    window.addEventListener('resize', schedule, options)
    viewport?.addEventListener('scroll', schedule, options)
    viewport?.addEventListener('resize', schedule, options)
    stage?.addEventListener('animationend', schedule, options)
    stage?.addEventListener('animationcancel', schedule, options)
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' ? hide() : schedule(), options)
    schedule()
    return () => {
      listeners.abort()
      sizes.disconnect()
      cancelAnimationFrame(frame)
      hide()
    }
  }, [place, theme])
  return <span className="audio-output" ref={slot} aria-hidden="true" />
}
