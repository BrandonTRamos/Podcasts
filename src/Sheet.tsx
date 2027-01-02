import {
  type ButtonHTMLAttributes, Children, createContext, type MouseEvent, type ReactNode, type RefObject,
  type SyntheticEvent, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from './Icons'
import { type PresencePhase, usePresence } from './motion'
import { countOpenPanel } from './openPanels'
import { usePullSheet } from './pullSheet'

/** How long a sheet takes to slide away. */
const LEAVE_MS = 280

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]'

/** The open sheets, the top one last. Only that one hears the keyboard. */
const stack: HTMLElement[] = []

/** Closes the sheet an action is in, then does the action. */
const Choose = createContext<(action: () => void) => void>((action) => action())

interface SheetProps {
  open: boolean
  onClose: () => void
  /** Its title, or the name of what it is about. */
  title: string
  /** The cover of what it is about. With one, or with `detail`, the head is laid out beside it. */
  cover?: ReactNode
  /** A line under the title. */
  detail?: string
  /** What opened it, to have the focus again. Without one, whatever had the focus before. */
  opener?: RefObject<HTMLElement | null>
  /** A confirmed action is being sent: nothing closes the sheet meanwhile. */
  busy?: boolean
  children: ReactNode
}

/**
 * The one sheet that comes up from the foot of the screen over everything
 * else, for menus, choices and confirmations. It is modal and keeps the focus
 * inside. Close, Escape, a tap outside and pulling it down call `onClose`, as
 * does choosing a `SheetTile` or `SheetAction`. One taller than the screen scrolls.
 *
 * It may be rendered anywhere: it is put at the end of the app, clear of what
 * is around its caller, and taps in it go no further. Keep it mounted and
 * turn `open` off for it to slide away.
 */
export function Sheet({ open, ...props }: SheetProps) {
  const { present, phase } = usePresence(open, LEAVE_MS)
  return present ? <Hosted {...props} open={open} phase={phase} /> : null
}

function Hosted(props: SheetProps & { phase: PresencePhase }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [host, setHost] = useState<Element | null>(null)
  useLayoutEffect(() => setHost(anchor.current!.closest('.app-shell') ?? document.body), [])
  return (
    <>
      <span ref={anchor} hidden />
      {host && createPortal(<Panel {...props} />, host)}
    </>
  )
}

const stop = (event: SyntheticEvent) => event.stopPropagation()

function Panel({ open, phase, onClose, title, cover, detail, opener, busy = false, children }: SheetProps & { phase: PresencePhase }) {
  const id = useId()
  const layer = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [before] = useState(() => document.activeElement)
  const pressedOutside = useRef<boolean | null>(null)
  const latest = useRef({ onClose, busy })
  useLayoutEffect(() => {
    latest.current = { onClose, busy }
  })

  const dismiss = () => {
    if (!latest.current.busy) latest.current.onClose()
  }
  usePullSheet(layer, panel, open, !busy, dismiss)

  const giveBack = () => {
    const target = opener?.current ?? before
    const now = document.activeElement
    // Something else has taken the focus meanwhile.
    if (now && now !== document.body && !layer.current?.contains(now)) return
    if (target instanceof HTMLElement && target !== document.body && target.isConnected) target.focus({ preventScroll: true })
  }
  const giveBackNow = useRef(giveBack)
  useLayoutEffect(() => {
    giveBackNow.current = giveBack
  })

  useLayoutEffect(() => {
    const sheet = panel.current!
    if (!open) return
    stack.push(sheet)
    if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true })
    const uncount = countOpenPanel()
    return () => {
      uncount()
      stack.splice(stack.indexOf(sheet), 1)
      giveBackNow.current()
    }
  }, [open])

  useEffect(() => {
    const sheet = panel.current!
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (stack.at(-1) !== sheet || event.defaultPrevented) return
      // A dialog of another kind has come up over it.
      const modal = (event.target as Element).closest?.('[aria-modal="true"], dialog[open]')
      if (modal && modal !== sheet) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!latest.current.busy) latest.current.onClose()
      } else if (event.key === 'Tab') {
        const stops = Array.from(sheet.querySelectorAll<HTMLElement>(TABBABLE))
          .filter((item) => item.tabIndex >= 0 && !item.matches(':disabled') && !item.closest('[hidden], [inert]'))
        const at = stops.indexOf(document.activeElement as HTMLElement)
        const next = event.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at + 1) % stops.length
        event.preventDefault()
        ;(stops[next] ?? sheet).focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const choose = (action: () => void) => {
    if (!open) return
    // Before the action, which may move the focus on or open another sheet.
    giveBack()
    onClose()
    action()
  }

  const tapOutside = (event: MouseEvent) => {
    event.stopPropagation()
    const fromInside = pressedOutside.current === false
    pressedOutside.current = null
    if (event.target === event.currentTarget && !fromInside) dismiss()
  }

  return (
    <div
      ref={layer}
      className="sheet-layer"
      data-phase={phase}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
      onClick={tapOutside}
      onPointerDown={(event) => {
        event.stopPropagation()
        pressedOutside.current = event.target === event.currentTarget
      }}
      onPointerMove={stop}
      onPointerUp={stop}
      onPointerCancel={stop}
      onContextMenu={stop}
    >
      <div
        ref={panel}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={detail ? `${id}-detail` : undefined}
        aria-busy={busy || undefined}
        tabIndex={-1}
      >
        <div className="sheet-scroll">
          <div className="sheet-head" data-subject={cover || detail ? 'true' : undefined}>
            {cover}
            <div className="sheet-titles">
              <h2 id={`${id}-title`}>{title}</h2>
              {detail && <p id={`${id}-detail`}>{detail}</p>}
            </div>
            <button type="button" className="sheet-close" aria-label="Close" disabled={busy} onClick={dismiss}>
              <CloseIcon size={16} />
            </button>
          </div>
          <div className="sheet-body">
            <Choose value={choose}>{children}</Choose>
          </div>
        </div>
      </div>
    </div>
  )
}

interface ActionProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'children' | 'type'> {
  icon?: ReactNode
  children: ReactNode
  onChoose: () => void
  /** Leaves the sheet open, for an action that shows its progress or asks first there. */
  keepOpen?: boolean
}

function useChoose(onChoose: () => void, keepOpen = false) {
  const choose = useContext(Choose)
  return () => (keepOpen ? onChoose() : choose(onChoose))
}

/** Up to three everyday actions side by side, at the top of a sheet. Nothing when there are none. */
export function SheetTiles({ children }: { children: ReactNode }) {
  const tiles = Children.toArray(children)
  return tiles.length > 0 ? <div className="sheet-tiles" role="group">{tiles}</div> : null
}

/** One of the `SheetTiles`: an icon over its name. */
export function SheetTile({ icon, children, onChoose, keepOpen, ...button }: ActionProps) {
  const choose = useChoose(onChoose, keepOpen)
  return (
    <button {...button} type="button" className="sheet-tile" onClick={choose}>
      {icon}
      <span>{children}</span>
    </button>
  )
}

/** Rows of actions grouped together. Nothing when there are none. */
export function SheetGroup({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children)
  return rows.length > 0 ? <div className="sheet-group" role="group">{rows}</div> : null
}

/** One row of a `SheetGroup`. Its `description` explains it without changing its name. */
export function SheetAction({ icon, children, description, onChoose, keepOpen, ...button }: ActionProps & { description?: string }) {
  const id = useId()
  const choose = useChoose(onChoose, keepOpen)
  return (
    <button
      aria-labelledby={description ? `${id}-name` : undefined}
      aria-describedby={description ? `${id}-about` : undefined}
      {...button}
      type="button"
      className="sheet-action"
      onClick={choose}
    >
      {icon}
      <span className="sheet-action-text">
        <span id={`${id}-name`}>{children}</span>
        {description && <small id={`${id}-about`}>{description}</small>}
      </span>
    </button>
  )
}
