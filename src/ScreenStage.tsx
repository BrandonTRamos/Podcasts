import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { useEdgeSwipe } from './edgeSwipe'
import type { ScreenTransition } from './motion'

/** How far down each screen was when the listener left it, by the screen's key. */
export type LeftOffsets = Map<string, number>

/**
 * Holds the current screen, and gives it a place of its own on the page, whose
 * one scroll every screen shares. A screen starts at its top, unless the
 * listener is `returning` to it: then it goes back to where they left it.
 *
 * Must be keyed by the screen, so that each has its own.
 */
export function ScreenStage({
  name,
  returning,
  leftAt,
  transition,
  onBack,
  children,
}: {
  /** The screen's key. */
  name: string
  returning: boolean
  leftAt: LeftOffsets
  transition: ScreenTransition
  /** What the screen's Back button does, for a swipe from the left edge. None where it has no such button. */
  onBack?: () => void
  children: ReactNode
}) {
  const stage = useRef<HTMLDivElement>(null)
  useEdgeSwipe(stage, onBack)
  const [offset] = useState(() => (returning && leftAt.get(name)) || 0)
  useLayoutEffect(() => {
    const stop = scrollPage(offset, stage.current!)
    // React runs this before it takes the screen off the page, so the page is still as the listener left it.
    return () => {
      stop()
      leftAt.set(name, window.scrollY)
    }
  }, [name, offset, leftAt])
  return (
    <div ref={stage} className="screen-stage" data-transition={transition}>
      {children}
    </div>
  )
}

/**
 * Scrolls the page to `offset`. A list still loading leaves the page too short
 * for that, so it tries again as the screen fills in, before each change is
 * painted, and meanwhile goes as far as it can. Once nothing on the screen is
 * marked `data-loading` (see `Loading`), it has all it is going to have, and
 * that is as far as it goes. The listener scrolling or using the screen puts an
 * end to it too, as does the function returned.
 */
function scrollPage(offset: number, stage: HTMLElement): () => void {
  if (window.scrollY !== offset) window.scrollTo(0, offset)
  let reached = window.scrollY
  // A page's furthest offset can be a fraction of a pixel short.
  const done = () => reached >= offset - 1 || !stage.querySelector('[data-loading]')
  if (done()) return () => {}

  const watch = new MutationObserver(() => {
    window.scrollTo(0, offset)
    reached = window.scrollY
    if (done()) stop()
  })
  // The browser's own scroll event, for the last screen's offset not fitting this one, moves nothing further.
  const onScroll = () => {
    if (Math.abs(window.scrollY - reached) > 1) stop()
  }
  const uses = ['touchmove', 'wheel', 'keydown', 'click'] as const
  function stop() {
    watch.disconnect()
    window.removeEventListener('scroll', onScroll)
    for (const use of uses) window.removeEventListener(use, stop, true)
  }
  watch.observe(stage, { childList: true, subtree: true, attributeFilter: ['data-loading'] })
  window.addEventListener('scroll', onScroll, { passive: true })
  // Capturing, as the click that led here is still on its way up to the window.
  for (const use of uses) window.addEventListener(use, stop, { capture: true, passive: true })
  return stop
}
