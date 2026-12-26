import { type ButtonHTMLAttributes, type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { MoreIcon } from './Icons'
import { usePresence } from './motion'
import { countOpenPanel } from './openPanels'

/**
 * A button that shows the actions given, in a panel beside it. Choosing one
 * closes the panel, as do Escape and a tap anywhere else. A click in the panel
 * goes no further, so what it sits in needn't tell it from its own.
 *
 * `buttonRef` is the button's, for a caller that moves the focus to it, and
 * `openRef` is given what opens the panel, for one with another way to. The
 * button can also be the handle its row is dragged by: `handle` is what that
 * takes, and `closed` keeps the panel shut meanwhile.
 */
export function MoreActions({ children, label = 'More actions', icon = <MoreIcon size={22} />, buttonRef, openRef, handle, closed = false }: {
  children: ReactNode
  label?: string
  icon?: ReactNode
  buttonRef?: Ref<HTMLButtonElement>
  openRef?: Ref<() => void>
  handle?: Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onTouchStart' | 'onContextMenu'>
  closed?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (closed && open) setOpen(false)
  const { present, phase } = usePresence(open, 160)
  const container = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useImperativeHandle(openRef, () => () => setOpen(true), [])

  /** Closes the panel. Focus in it, as from the keyboard, goes back to the button, unless an action has moved it on. */
  function closeFromInside() {
    if (panel.current?.contains(document.activeElement)) container.current?.querySelector('button')?.focus()
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const uncount = countOpenPanel()
    // Clear of the bars at the foot of the screen, which would otherwise cover the last rows' actions.
    panel.current?.scrollIntoView?.({ block: 'nearest' })
    const closeOnOutsideTap = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeFromInside()
    }
    document.addEventListener('pointerdown', closeOnOutsideTap)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      uncount()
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
            event.stopPropagation()
            if ((event.target as Element).closest('button')) closeFromInside()
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
