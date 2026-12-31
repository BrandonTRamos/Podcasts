import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fingerClaimed } from './finger'
import { RefreshIcon } from './Icons'

/** How far the finger must travel down before a pull counts as one, rather than a tap or a sideways swipe. */
const START_PX = 10
/** How far the screen must come down for letting go to refresh. */
export const PULL_THRESHOLD_PX = 70
/** Where the screen rests while refreshing: low enough to show the spinner above it. */
const REFRESHING_PX = 56
/** How far the screen could come down with an endless pull: it gives less the further it goes. */
const STRETCH_PX = 160
/** The least time the spinner spins, so a quick refresh still reads as one. */
const MIN_SPIN_MS = 600
/** How long a failed refresh's message stays up. */
const FAILURE_MS = 4000

type Phase = 'idle' | 'pulling' | 'refreshing' | 'failed'

/** How far the screen comes down for the finger's travel: as a rubber band, giving less the further it is pulled. */
const stretched = (travel: number) => STRETCH_PX * (1 - 1 / ((travel * 0.8) / STRETCH_PX + 1))

function setPullVars(element: HTMLDivElement | null, distance: number) {
  if (!element) return
  element.style.setProperty('--pull', `${distance}px`)
  element.style.setProperty('--pull-shown', String(Math.min(1, distance / PULL_THRESHOLD_PX)))
  element.style.setProperty('--pull-turn', `${(distance / PULL_THRESHOLD_PX) * 270}deg`)
}

/**
 * Pulling down from the top of the page, then letting go, refreshes, as in
 * any phone app: the whole screen (`children`) follows the finger down,
 * uncovering a spinner above it, and rests just below the spinner while
 * `onRefresh` runs, then slides back up. A pull not far enough springs back
 * with nothing done. A drag under way (of a podcast held to move it) or an
 * open dialog keeps the finger to itself, as does a screen not `enabled`.
 */
export function PullToRefresh({
  enabled,
  onRefresh,
  children,
}: {
  enabled: boolean
  onRefresh: () => Promise<void>
  children: ReactNode
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const container = useRef<HTMLDivElement>(null)
  const latest = useRef({ onRefresh, phase })
  useLayoutEffect(() => {
    latest.current = { onRefresh, phase }
  })

  useLayoutEffect(() => {
    if (!enabled) return
    let touch: { startX: number; startY: number; pulling: boolean; distance: number } | null = null

    const atTop = () => window.scrollY <= 0
    const dialogOpen = () => document.querySelector('[aria-modal="true"], dialog[open]') !== null
    const busy = () => latest.current.phase === 'refreshing'

    const onStart = (event: TouchEvent) => {
      // A second finger or a new touch after a missed touchend abandons the old pull.
      cancel()
      if (event.touches.length !== 1 || !atTop() || busy() || fingerClaimed() || dialogOpen()) {
        return
      }
      const { clientX, clientY } = event.touches[0]
      touch = { startX: clientX, startY: clientY, pulling: false, distance: 0 }
    }

    // Never passive: iOS decides at the touch's start whether its moves can be
    // stopped from scrolling (and bouncing) the page, which the pull replaces.
    const onMove = (event: TouchEvent) => {
      if (!touch) return
      if (event.touches.length !== 1 || fingerClaimed()) return cancel()
      const { clientX, clientY } = event.touches[0]
      const down = clientY - touch.startY
      if (!touch.pulling) {
        const across = Math.abs(clientX - touch.startX)
        // Scrolling up into the page, or swiping sideways, is not a pull.
        if (down < -START_PX || across > START_PX) {
          touch = null
          return
        }
        if (down < START_PX || !atTop()) return
        touch.pulling = true
        container.current?.classList.add('following')
        setPhase('pulling')
      }
      if (event.cancelable) event.preventDefault()
      touch.distance = stretched(Math.max(0, down - START_PX))
      setPullVars(container.current, touch.distance)
    }

    const onEnd = () => {
      if (!touch || touch.distance < PULL_THRESHOLD_PX) return cancel()
      touch = null
      void refresh()
    }

    function cancel() {
      const wasPulling = touch?.pulling
      touch = null
      if (wasPulling) {
        container.current?.classList.remove('following')
        setPullVars(container.current, 0)
        setPhase('idle')
      }
    }

    async function refresh() {
      container.current?.classList.remove('following')
      setPullVars(container.current, REFRESHING_PX)
      setPhase('refreshing')
      const spun = new Promise((resolve) => setTimeout(resolve, MIN_SPIN_MS))
      try {
        await Promise.all([latest.current.onRefresh(), spun])
        setPullVars(container.current, 0)
        setPhase('idle')
      } catch {
        await spun
        setPullVars(container.current, 0)
        setPhase('failed')
      }
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', cancel)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      cancel()
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', cancel)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [enabled])

  useEffect(() => {
    if (phase !== 'failed') return
    const timer = setTimeout(() => setPhase('idle'), FAILURE_MS)
    return () => clearTimeout(timer)
  }, [phase])

  useLayoutEffect(() => {
    if (phase === 'pulling') return
    setPullVars(container.current, phase === 'refreshing' ? REFRESHING_PX : 0)
  }, [phase])

  const classes = ['pull-refresh', phase === 'pulling' && 'following', phase === 'refreshing' && 'refreshing']

  return (
    <div ref={container} className={classes.filter(Boolean).join(' ')}>
      {enabled && (
        <div className="pull-refresh-spinner" aria-hidden="true">
          <RefreshIcon size={22} />
        </div>
      )}
      {enabled && phase === 'refreshing' && (
        <span className="visually-hidden" role="status">
          Refreshing…
        </span>
      )}
      {phase === 'failed' && (
        <p className="pull-refresh-failed" role="alert">
          Couldn’t refresh. Check your connection and try again.
        </p>
      )}
      {/* Moved by `top`, not a transform, which would pin the screen's fixed dialogs and sheets to it. */}
      <div className="pull-refresh-screen" data-enabled={enabled || undefined}>{children}</div>
    </div>
  )
}
