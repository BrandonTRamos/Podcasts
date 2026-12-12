import { type ReactNode, useState } from 'react'
import { type PresencePhase, usePresence, useSlidingPill } from './motion'

/**
 * Unfolds its contents smoothly downwards when opened and folds them back up
 * when closed, using a CSS grid-row transition. Unmounts cleanly when closed
 * (synchronously when animations are off, so assistive technology and tests
 * never see hidden controls).
 */
export function Collapsible({
  open,
  immediate = false,
  durationMs = 260,
  id,
  className,
  children,
}: {
  open: boolean
  /** Skip animation (e.g. while dragging so drop-zone measurements stay exact). */
  immediate?: boolean
  durationMs?: number
  id?: string
  className?: string
  children: ReactNode
}) {
  const { present, phase } = usePresence(open, durationMs, immediate)
  if (!present) return null
  const classes = ['collapsible', className].filter(Boolean).join(' ')
  return (
    <div
      id={id}
      className={classes}
      data-phase={phase}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
    >
      <div className="collapsible-inner">{children}</div>
    </div>
  )
}

/**
 * Wraps a dialog or confirm sheet that renders conditionally so it animates in
 * smoothly and fades/slides out before unmounting. During close, it is marked
 * `inert` and `aria-hidden` so taps pass through immediately.
 */
export function AnimatedOverlay({
  phase,
  className,
  children,
}: {
  phase: PresencePhase
  className?: string
  children: ReactNode
}) {
  const closing = phase === 'closing'
  const classes = ['overlay-layer', className].filter(Boolean).join(' ')
  return (
    <div
      className={classes}
      data-phase={phase}
      aria-hidden={closing || undefined}
      inert={closing || undefined}
    >
      {children}
    </div>
  )
}

/**
 * Animates a view controlled by a horizontal set of tabs/pills (segmented
 * control or show-notes pills) with a directional horizontal slide matching the
 * left-to-right order of `order`. Never animates on first mount.
 */
export function DirectionalView<T extends string>({
  value,
  order,
  className,
  children,
}: {
  value: T
  order: readonly T[]
  className?: string
  children: ReactNode
}) {
  const [prev, setPrev] = useState<T>(value)
  const [direction, setDirection] = useState<'none' | 'from-right' | 'from-left'>('none')

  if (value !== prev) {
    const nextDir = order.indexOf(value) > order.indexOf(prev) ? 'from-right' : 'from-left'
    setPrev(value)
    setDirection(nextDir)
  }

  const classes = ['directional-view', className].filter(Boolean).join(' ')
  return (
    <div key={value} className={classes} data-direction={direction}>
      {children}
    </div>
  )
}

/** The selector and slide animation share the same view order. */
export function ViewTabs<T extends string>({ label, views, value, onSelect }: {
  label: string
  views: readonly { view: T; label: string }[]
  value: T
  onSelect: (view: T) => void
}) {
  const bar = useSlidingPill<HTMLDivElement>('button[aria-selected="true"]', value)
  return (
    <div ref={bar} className="segmented" role="tablist" aria-label={label}>
      <span className="segmented-pill" aria-hidden="true" />
      {views.map(({ view, label }) => (
        <button key={view} type="button" role="tab" aria-selected={view === value} onClick={() => onSelect(view)}>
          {label}
        </button>
      ))}
    </div>
  )
}
