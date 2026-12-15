import { useEffect, useRef } from 'react'

export function SequenceConfirmation({ title, detail, clear, onConfirm, onCancel }: {
  clear?: boolean
  title: string
  detail: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      className="sequence-confirmation"
      aria-labelledby="sequence-title"
      aria-describedby="sequence-detail"
      onCancel={onCancel}
      onClick={event => { if (event.target === event.currentTarget) onCancel() }}
    >
      <section>
        <h2 id="sequence-title">{title}</h2>
        <p id="sequence-detail">{detail}</p>
        <button type="button" className={clear ? 'clear-sequence' : 'primary'} onClick={onConfirm}>
          {clear ? 'Clear sequential playback' : 'Play from here'}
        </button>
        <button type="button" autoFocus onClick={onCancel}>Cancel</button>
      </section>
    </dialog>
  )
}
