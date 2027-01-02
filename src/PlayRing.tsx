import { PauseIcon, PlayIcon } from './Icons'

/**
 * Plays what its row is for, or pauses it while it plays, inside a ring that
 * shows the share heard, filled while it plays. Every list of episodes or books uses it. Its name is
 * "Play" or "Pause", the title, then the length or time left, if known.
 */
export function PlayRing({ title, amount, share, playing, disabled, onClick }: {
  title: string
  amount: string | null
  /** The share heard, from 0 to 1. */
  share: number
  playing: boolean
  disabled: boolean
  onClick: () => void
}) {
  const action = `${playing ? 'Pause' : 'Play'} ${title}`
  return (
    <button
      type="button"
      className="plain play-ring"
      data-playing={playing || undefined}
      aria-label={amount === null ? action : `${action}, ${amount}`}
      disabled={disabled}
      onClick={onClick}
    >
      <RingArc share={share} />
      {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
    </button>
  )
}

/** The ring itself, for the share given, from 0 to 1. It fills a `play-ring`. */
export function RingArc({ share }: { share: number }) {
  return (
    <svg className="play-ring-arc" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" />
      {share > 0 && <circle cx="20" cy="20" r="17" pathLength={100} strokeDasharray={`${share * 100} 100`} />}
    </svg>
  )
}
