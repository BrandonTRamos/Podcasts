import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { MoreActions } from './MoreActions'
import { useBookDownloadState } from './useBookDownloads'
import type { Books } from './useBooks'

const problems = {
  unreachable: 'Audiobookshelf is unreachable. Only downloaded audiobooks can play offline.',
  expired: 'Your Audiobookshelf session expired. Sign in again.',
  denied: 'Sign-in failed. Check your username and password.',
  noLibraries: 'This account has no accessible book libraries.',
  invalid: 'Enter an HTTPS server address without a path, query or credentials.',
  storage: 'Couldn’t access this device’s book library. Try again.',
}

const SIGN_IN_AGAIN = new Set<keyof typeof problems>(['expired', 'denied', 'noLibraries', 'invalid'])

function connectionOf({ catalog, online }: Books) {
  const connected = !!catalog?.library
  const problem = catalog?.problem ?? (connected && !online ? 'unreachable' : undefined)
  return { connected, problem, signInAgain: !!problem && SIGN_IN_AGAIN.has(problem) }
}

function ConnectButton({ shelf }: { shelf: Books }) {
  return (
    <button type="button" className="primary" disabled={shelf.busy} onClick={() => void shelf.connect()}>
      {connectionOf(shelf).connected ? 'Reconnect Audiobookshelf' : 'Connect Audiobookshelf'}
    </button>
  )
}

function RefreshButton({ shelf, children }: { shelf: Books; children: string }) {
  return (
    <button type="button" disabled={shelf.busy || connectionOf(shelf).signInAgain} onClick={() => void shelf.refresh()}>
      {children}
    </button>
  )
}

const EMPTY = 'No audiobooks yet. Add a book in Audiobookshelf, then refresh.'

/** The connection in Settings: always there, with everything that can be done with it. */
export function BookConnection({ shelf }: { shelf: Books }) {
  const { catalog, busy } = shelf
  const { downloadProblem } = useBookDownloadState(shelf)
  const [asking, setAsking] = useState(false)
  const { connected, problem, signInAgain } = connectionOf(shelf)
  return (
    <>
      <section className="tray book-connection" aria-labelledby="book-connection">
        <h2 id="book-connection">Audiobookshelf</h2>
        {connected && <p>{catalog?.library}</p>}
        {problem && <p role="alert">{problems[problem]}</p>}
        {downloadProblem && <p role="alert">{downloadProblem}</p>}
        {busy && <p role="status">Loading audiobooks…</p>}
        {!busy && !problem && connected && !catalog?.books.length && <p>{EMPTY}</p>}
        {catalog &&
          (!connected || signInAgain ? (
            <ConnectButton shelf={shelf} />
          ) : (
            <RefreshButton shelf={shelf}>{problem ? 'Retry' : 'Refresh books'}</RefreshButton>
          ))}
        {connected && (
          <button type="button" onClick={() => setAsking(true)}>
            Disconnect Audiobookshelf
          </button>
        )}
      </section>
      {connected && asking && <ConfirmDisconnect shelf={shelf} onClose={() => setAsking(false)} />}
    </>
  )
}

/** The connection over the audiobooks: there only while it needs the listener, with the one thing to do about it. */
export function BookConnectionNotice({ shelf }: { shelf: Books }) {
  const { connected, problem, signInAgain } = connectionOf(shelf)
  if (!shelf.catalog || (connected && !problem && shelf.catalog.books.length > 0)) return null
  return (
    <section className="tray book-connection" aria-labelledby="book-connection">
      <h2 id="book-connection">Audiobookshelf</h2>
      {problem ? <p role="alert">{problems[problem]}</p> : connected && <p>{EMPTY}</p>}
      {!connected || signInAgain ? <ConnectButton shelf={shelf} /> : problem && <RefreshButton shelf={shelf}>Retry</RefreshButton>}
    </section>
  )
}

/** What went wrong with storing a download, over the audiobooks. */
export function BookDownloadProblem({ shelf }: { shelf: Books }) {
  const { downloadProblem } = useBookDownloadState(shelf)
  return downloadProblem && <p role="alert">{downloadProblem}</p>
}

/** The line under the title. It stays while empty, so that a refresh is announced. */
export function BookCount({ shelf }: { shelf: Books }) {
  const count = shelf.catalog?.books.length ?? 0
  return (
    <p className="library-count" role="status">
      {shelf.busy ? 'Refreshing…' : count > 0 && (count === 1 ? '1 audiobook' : `${count} audiobooks`)}
    </p>
  )
}

/** What can be done with a connection, beside the title. */
export function BookConnectionMenu({ shelf }: { shelf: Books }) {
  const [asking, setAsking] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  if (!connectionOf(shelf).connected) return null
  return (
    <>
      <MoreActions buttonRef={more}>
        <RefreshButton shelf={shelf}>Refresh books</RefreshButton>
        <button type="button" onClick={() => setAsking(true)}>
          Disconnect Audiobookshelf
        </button>
      </MoreActions>
      {asking && <ConfirmDisconnect shelf={shelf} onClose={() => setAsking(false)} returnTo={more} />}
    </>
  )
}

/** The focus returns to what it was asked from, or to `returnTo` where that is gone by then, as a menu's action is. */
function ConfirmDisconnect({ shelf, onClose, returnTo }: {
  shelf: Books
  onClose: () => void
  returnTo?: RefObject<HTMLButtonElement | null>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  // Closed before it is taken off the page, as the focus isn't given back after.
  useLayoutEffect(() => {
    const modal = dialog.current!
    const back = returnTo?.current
    modal.showModal()
    return () => {
      modal.close()
      back?.focus()
    }
  }, [returnTo])
  return (
    <dialog
      ref={dialog}
      className="confirm-sheet disconnect-books"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="disconnect-title"
      aria-describedby="disconnect-detail"
      onCancel={onClose}
    >
      <h2 id="disconnect-title">Disconnect Audiobookshelf?</h2>
      <p id="disconnect-detail">Downloaded audiobooks will be removed from this iPhone. Your saved places are kept.</p>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      <button
        type="button"
        className="primary"
        onClick={() => {
          onClose()
          void shelf.disconnect()
        }}
      >
        Disconnect
      </button>
    </dialog>
  )
}
