import { type ButtonHTMLAttributes, type ReactNode, type Ref, useEffect, useRef, useState } from 'react'
import { MoreIcon } from './Icons'
import { usePresence } from './motion'

/**
 * A button that shows the actions given, in a panel beside it. Choosing one
 * closes the panel, as do Escape and a tap anywhere else. `buttonRef` is the
 * button's, for a caller that moves the focus to it. The button can also be the
 * handle its row is dragged by: `handle` is what that takes, and `closed` keeps
 * the panel shut meanwhile.
 */
export function MoreActions({ children, label = 'More actions', icon = <MoreIcon size={22} />, buttonRef, handle, closed = false }: {
  children: ReactNode
  label?: string
  icon?: ReactNode
  buttonRef?: Ref<HTMLButtonElement>
  handle?: Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onTouchStart' | 'onContextMenu'>
  closed?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (closed && open) setOpen(false)
  const { present, phase } = usePresence(open, 160)
  const container = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    // Clear of the bars at the foot of the screen, which would otherwise cover the last rows' actions.
    panel.current?.scrollIntoView?.({ block: 'nearest' })
    const closeOnOutsideTap = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideTap)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideTap)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  return (
    <div className="more-actions" ref={container}>
      <button
        ref={buttonRef}
        type="button"
        className="icon-button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        {...handle}
      >
        {icon}
      </button>
      {present && (
        <div
          className="more-actions-panel"
          data-phase={phase}
          role="group"
          aria-label={label}
          aria-hidden={!open || undefined}
          inert={!open || undefined}
          ref={panel}
          onClick={(event) => {
            if ((event.target as Element).closest('button')) setOpen(false)
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
