import { type ReactNode, useMemo, useState } from 'react'
import { ExternalLink } from './ExternalLink'
import { Loading } from './Loading'
import { DirectionalView } from './MotionViews'
import { type NoteLink, sanitiseMarkup } from './sanitiseMarkup'
import { TimestampControlsContext } from './timestampContext'
import { safeHref, shortAddress } from './webAddresses'

const SECTION_ORDER: readonly Section[] = ['notes', 'links', 'transcript']

/**
 * An episode's show notes, safe to display. Feeds write them as HTML or as
 * plain text, and either way they are untrusted (see `sanitiseMarkup.tsx`).
 *
 * They sit on a card. Notes with text have two pills above it: Notes, and
 * Links, which lists the links found in them by themselves. Notes with no
 * links have nothing behind Links, so it can't be chosen. An episode with a
 * transcript has a third, Transcript, and the pills show whatever the notes
 * hold; choosing it shows `transcript` on the card, and tells `onChooseTranscript`.
 */
export function ShowNotes({ notes, onSeek, seekDisabled = false, transcript = null, onChooseTranscript }: {
  notes: ShowNotesState
  onSeek: (seconds: number) => void
  seekDisabled?: boolean
  /** What the card shows when Transcript is chosen; null when the episode has no transcript. */
  transcript?: ReactNode
  onChooseTranscript?: () => void
}) {
  const [chosen, setChosen] = useState<Section>('notes')
  const text = notes.status === 'loaded' ? notes.notes : null
  const rendered = useMemo(() => (text === null ? null : sanitiseMarkup(text, 'context')), [text])
  const timestampControls = useMemo(() => ({ onSeek, disabled: seekDisabled }), [onSeek, seekDisabled])
  const links = rendered?.links ?? []
  const hasTranscript = transcript !== null
  const showing = sectionShown(chosen, { hasLinks: links.length > 0, hasTranscript })

  let card: ReactNode
  switch (showing) {
    case 'transcript':
      card = transcript
      break
    case 'links':
      card = <NoteLinks links={links} />
      break
    case 'notes':
      card = (
        <section
          aria-label="Show notes"
          className={rendered?.keepLineBreaks ? 'show-notes show-notes-line-breaks' : 'show-notes'}
        >
          {notes.status === 'loading' && <Loading>Loading show notes…</Loading>}
          {notes.status === 'failed' && <p role="alert">Couldn’t load the show notes.</p>}
          {notes.status === 'loaded' &&
            (rendered?.hasText ? rendered.content : <p className="show-notes-empty">This episode has no show notes.</p>)}
        </section>
      )
  }
  return (
    <div className="show-notes-area tray">
      {(rendered?.hasText || hasTranscript) && (
        <div className="show-notes-sections" role="group" aria-label="Episode sections">
          <button type="button" aria-pressed={showing === 'notes'} onClick={() => setChosen('notes')}>
            Notes
          </button>
          <button
            type="button"
            aria-pressed={showing === 'links'}
            disabled={links.length === 0}
            onClick={() => setChosen('links')}
          >
            Links
          </button>
          {hasTranscript && (
            <button
              type="button"
              aria-pressed={showing === 'transcript'}
              onClick={() => {
                setChosen('transcript')
                onChooseTranscript?.()
              }}
            >
              Transcript
            </button>
          )}
        </div>
      )}
      <div className="show-notes-card">
        <TimestampControlsContext.Provider value={timestampControls}>
          <DirectionalView value={showing} order={SECTION_ORDER}>
            {card}
          </DirectionalView>
        </TimestampControlsContext.Provider>
      </div>
    </div>
  )
}

/** What the card can show, chosen by the pills above it. */
type Section = 'notes' | 'links' | 'transcript'

/** The section chosen, or the notes when there is nothing behind it. */
function sectionShown(chosen: Section, { hasLinks, hasTranscript }: { hasLinks: boolean; hasTranscript: boolean }): Section {
  if (chosen === 'links' && !hasLinks) return 'notes'
  if (chosen === 'transcript' && !hasTranscript) return 'notes'
  return chosen
}

/** The notes' links by themselves, each once, in the order the notes have them. */
function NoteLinks({ links }: { links: NoteLink[] }) {
  return (
    <section aria-label="Links" className="show-notes-links">
      <ul>
        {links.map(({ href, label }) => (
          <li key={href}>
            <ExternalLink href={href}>{label}</ExternalLink>
            {!isAddress(label, href) && <span>{shortAddress(href)}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Whether a link's label is just its address, written out. */
function isAddress(label: string, href: string): boolean {
  return safeHref(label) === href || label === shortAddress(href)
}

/** Show notes as they arrive: null once loaded means the episode has none. */
export type ShowNotesState = { status: 'loading' } | { status: 'failed' } | { status: 'loaded'; notes: string | null }
