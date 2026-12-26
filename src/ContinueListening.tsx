import { formatClock, formatDuration, hasLength } from './format'
import { PlayIcon } from './Icons'
import type { Episode } from './services'

/** Where a podcast's sequential playback would carry on, as its page offers it. */
export type SequencePlace = {
  episode: Pick<Episode, 'title' | 'durationSeconds'>
  position: number
  /** Its episode came out after the listener had caught up. */
  newRelease?: boolean
  /** Present when the episodes couldn't be loaded in order: tries again. */
  retry?: () => void
}

/**
 * Continue listening: the page's one solid button, with the episode and how
 * much of it is left. Its name for assistive technology has the exact place
 * too. Under it, when the order couldn't be loaded, a message and Retry.
 */
export function ContinueListening({ place, onContinue }: { place: SequencePlace; onContinue: () => void }) {
  const { episode, position, newRelease, retry } = place
  const length = hasLength(episode) ? episode.durationSeconds : null
  const clock = formatClock(position) + (length === null ? '' : ` of ${formatClock(length)}`)
  return (
    <section className="sequence-resume">
      <button type="button" onClick={retry ?? onContinue}>
        <PlayIcon size={24} />
        <span>
          <strong>Continue listening</strong>{' '}
          <small>
            <span>{episode.title}</span>
            <span aria-hidden="true"> ·</span>{' '}
            {newRelease ? (
              <>
                <span className="sequence-left">New episode</span>{' '}
                <span className="visually-hidden">· {clock}</span>
              </>
            ) : length === null ? (
              <span className="sequence-left">{clock}</span>
            ) : (
              <>
                <span className="visually-hidden">{clock} ·</span>{' '}
                <span className="sequence-left">{formatDuration(Math.max(length - position, 0))} left</span>
              </>
            )}
          </small>
        </span>
      </button>
      {retry && (
        <div className="sequence-retry" role="alert">
          Couldn’t load the episodes in order. Your place is saved.
          <button type="button" onClick={retry}>Retry</button>
        </div>
      )}
    </section>
  )
}
