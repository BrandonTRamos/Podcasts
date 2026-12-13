import { type ReactNode, useEffect, useEffectEvent } from 'react'

/** All four dialogs dismiss on Escape or a tap on the backdrop. */
export function Dialog({ id, title, className = 'dialog', onClose, children }: {
  id: string
  title: string
  className?: string
  onClose: () => void
  children: ReactNode
}) {
  const close = useEffectEvent(onClose)
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // A category dialog can sit inside the show details sheet. Only dismiss the top dialog.
      event.preventDefault()
      close()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [])

  return (
    <div className="dialog-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <section className={className} role="dialog" aria-modal="true" aria-labelledby={id}>
        <h2 id={id}>{title}</h2>
        {children}
      </section>
    </div>
  )
}

export function DialogActions({ onClose, cancel = 'Cancel', submit, busy }: {
  onClose: () => void
  cancel?: string
  submit?: string
  busy?: boolean
}) {
  return (
    <div className="dialog-actions">
      <button type="button" onClick={onClose}>{cancel}</button>
      {submit && <button type="submit" className="primary" disabled={busy}>{submit}</button>}
    </div>
  )
}
