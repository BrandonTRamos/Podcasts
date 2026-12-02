import { useCallback, useEffect, useRef, useState } from 'react'
import type { Cue, DataApi } from './services'

/** A transcript as it arrives: not asked for until it is first shown. */
export type TranscriptState =
  | { status: 'notAsked' }
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'loaded'; cues: Cue[] }

/**
 * The episode's transcript, asked for by `load`: not before, so browsing
 * episodes fetches none. Loading again after a failure asks again; once
 * loaded or loading, it does nothing. What is found is kept while the screen
 * is open; the data API remembers it for longer.
 */
export function useTranscript(data: Pick<DataApi, 'getTranscript'>, episodeId: string) {
  const [state, setState] = useState<TranscriptState>({ status: 'notAsked' })
  const status = useRef(state.status)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const load = useCallback(() => {
    if (status.current === 'loading' || status.current === 'loaded') return
    const set = (next: TranscriptState) => {
      status.current = next.status
      if (mounted.current) setState(next)
    }
    set({ status: 'loading' })
    data.getTranscript(episodeId).then(
      (cues) => set({ status: 'loaded', cues }),
      () => set({ status: 'failed' }),
    )
  }, [data, episodeId])

  return { state, load }
}
