import { type ReactNode, useDeferredValue, useMemo } from 'react'
import { type FoldedText, foldForSearch, type WordMark, wordFinder } from '../amplify/feeds/matchWords'
import { formatClock } from './format'
import type { Cue } from './services'
import type { TranscriptState } from './useTranscript'

/** A cue shown, with where the words searched for lie in its speaker and text (none when nothing is searched for). */
type CueShown = { cue: Cue; speakerMarks: WordMark[]; textMarks: WordMark[] }

/**
 * The transcript, shown on the show notes' card when Transcript is chosen,
 * with a field to search it. Text and speakers are rendered as text: nothing
 * from a transcript, or from a search, is ever set as HTML.
 */
export function TranscriptView({ transcript, search, onSearch, onRetry, onSeek, seekDisabled }: {
  transcript: TranscriptState
  /** The words searched for, as typed: kept by the episode's screen, so they outlast a change of pill. */
  search: string
  onSearch: (search: string) => void
  onRetry: () => void
  onSeek: (seconds: number) => void
  seekDisabled: boolean
}) {
  const cues = transcript.status === 'loaded' ? transcript.cues : null
  // Typing goes on at once; the results follow when there is time for them.
  const searched = useDeferredValue(search)
  // Folded once a transcript, when first searched, so each word typed only looks through them.
  const folded = useMemo(() => cues && lazily(() => cues.map((cue) => [foldForSearch(cue.speaker ?? ''), foldForSearch(cue.text)])), [cues])
  const results = useMemo(() => cues && folded && searchCues(cues, folded, searched), [cues, folded, searched])
  return (
    <section aria-label="Transcript" className="transcript">
      {(transcript.status === 'notAsked' || transcript.status === 'loading') && <p>Loading the transcript…</p>}
      {transcript.status === 'failed' && (
        <div className="transcript-failed">
          <p role="alert">Couldn’t load the transcript.</p>
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
      {cues &&
        results &&
        (cues.length > 0 ? (
          <>
            <input
              type="search"
              className="transcript-search"
              aria-label="Search the transcript"
              placeholder="Search"
              autoComplete="off"
              enterKeyHint="search"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
            />
            {/* Always there, so a screen reader announces each change of it. */}
            <p role="status" className="transcript-search-status">
              {results.searched && searchStatus(results.shown.length, searched)}
            </p>
            {results.shown.length > 0 && (
              <CueList shown={results.shown} searched={results.searched} onSeek={onSeek} seekDisabled={seekDisabled} />
            )}
          </>
        ) : (
          <p className="transcript-empty">This episode has no transcript.</p>
        ))}
    </section>
  )
}

function searchStatus(count: number, search: string): string {
  if (count === 0) return `Nothing in the transcript matches “${search.trim()}”.`
  return count === 1 ? '1 passage matches.' : `${count} passages match.`
}

/** The cues that have every word searched for, with their marks; every cue, unmarked, when no words are. */
function searchCues(cues: Cue[], folded: () => FoldedText[][], search: string): { searched: boolean; shown: CueShown[] } {
  const find = wordFinder(search)
  if (!find) return { searched: false, shown: cues.map((cue) => ({ cue, speakerMarks: [], textMarks: [] })) }
  const shown: CueShown[] = []
  // The speaker's name counts as part of its cue.
  for (const [i, speakerAndText] of folded().entries()) {
    const marks = find(speakerAndText)
    if (marks) shown.push({ cue: cues[i], speakerMarks: marks[0], textMarks: marks[1] })
  }
  return { searched: true, shown }
}

/** A value worked out the first time it is asked for. */
function lazily<T>(work: () => T): () => T {
  let value: { is: T } | null = null
  return () => (value ??= { is: work() }).is
}

/**
 * Cues, in order: each with its time as a button that plays from there (none
 * when the file gives no time), its speaker when named, and its text. In the
 * whole transcript a speaker is shown only when not the one of the cue
 * before; in the results of a search, always, as the cue before may be far off.
 */
function CueList({ shown, searched, onSeek, seekDisabled }: {
  shown: CueShown[]
  searched: boolean
  onSeek: (seconds: number) => void
  seekDisabled: boolean
}) {
  return (
    <ol className="transcript-cues">
      {shown.map(({ cue, speakerMarks, textMarks }, i) => (
        <li key={i}>
          {cue.startSeconds !== null && (
            <CueTime seconds={cue.startSeconds} onSeek={onSeek} disabled={seekDisabled} />
          )}
          {cue.speaker && (searched || cue.speaker !== shown[i - 1]?.cue.speaker) && (
            <p className="transcript-speaker">
              <Marked text={cue.speaker} marks={speakerMarks} />
            </p>
          )}
          <p className="transcript-text">
            <Marked text={cue.text} marks={textMarks} />
          </p>
        </li>
      ))}
    </ol>
  )
}

/** A text split into pieces of text, those marked in `<mark>`: no markup is built from the text itself. */
function Marked({ text, marks }: { text: string; marks: WordMark[] }) {
  if (marks.length === 0) return text
  const pieces: ReactNode[] = []
  let at = 0
  for (const { start, end } of marks) {
    if (start > at) pieces.push(text.slice(at, start))
    pieces.push(<mark key={start}>{text.slice(start, end)}</mark>)
    at = end
  }
  if (at < text.length) pieces.push(text.slice(at))
  return pieces
}

function CueTime({ seconds, onSeek, disabled }: { seconds: number; onSeek: (seconds: number) => void; disabled: boolean }) {
  const clock = formatClock(seconds)
  return (
    <button type="button" className="transcript-time" aria-label={`Play from ${clock}`} disabled={disabled} onClick={() => onSeek(seconds)}>
      {clock}
    </button>
  )
}
