import { formatClock } from './format'
import type { Cue } from './services'
import type { TranscriptState } from './useTranscript'

/**
 * The transcript, shown on the show notes' card when Transcript is chosen.
 * Text and speakers are rendered as text: nothing from a transcript is ever
 * set as HTML.
 */
export function TranscriptView({ transcript, onRetry, onSeek, seekDisabled }: {
  transcript: TranscriptState
  onRetry: () => void
  onSeek: (seconds: number) => void
  seekDisabled: boolean
}) {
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
      {transcript.status === 'loaded' &&
        (transcript.cues.length > 0 ? (
          <CueList cues={transcript.cues} onSeek={onSeek} seekDisabled={seekDisabled} />
        ) : (
          <p className="transcript-empty">This episode has no transcript.</p>
        ))}
    </section>
  )
}

/**
 * Cues, in order: each with its time as a button that plays from there (none
 * when the file gives no time), its speaker when named and not the one of the
 * cue shown before, and its text.
 */
export function CueList({ cues, onSeek, seekDisabled }: {
  cues: Cue[]
  onSeek: (seconds: number) => void
  seekDisabled: boolean
}) {
  return (
    <ol className="transcript-cues">
      {cues.map((cue, i) => (
        <li key={i}>
          {cue.startSeconds !== null && (
            <CueTime seconds={cue.startSeconds} onSeek={onSeek} disabled={seekDisabled} />
          )}
          {cue.speaker && cue.speaker !== cues[i - 1]?.speaker && <p className="transcript-speaker">{cue.speaker}</p>}
          <p className="transcript-text">{cue.text}</p>
        </li>
      ))}
    </ol>
  )
}

function CueTime({ seconds, onSeek, disabled }: { seconds: number; onSeek: (seconds: number) => void; disabled: boolean }) {
  const clock = formatClock(seconds)
  return (
    <button type="button" className="transcript-time" aria-label={`Play from ${clock}`} disabled={disabled} onClick={() => onSeek(seconds)}>
      {clock}
    </button>
  )
}
