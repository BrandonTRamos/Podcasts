export interface Sequence {
  podcastId: string
  episodeId: string
  position: number
  state: 'playing' | 'caughtUp' | 'cleared'
  changedAt: string
}

/** Both the model subscription and a conditional write return the same optional fields. */
export function sequenceOf(record: {
  id: string
  sequenceEpisodeId?: string | null
  sequenceState?: Sequence['state'] | null
  sequencePosition?: number | null
  sequenceChangedAt?: string | null
}): Sequence | undefined {
  const { id: podcastId, sequenceEpisodeId: episodeId, sequenceState: state,
    sequencePosition: position, sequenceChangedAt: changedAt } = record
  if (episodeId && state && position != null && changedAt) return { podcastId, episodeId, position, state, changedAt }
}
