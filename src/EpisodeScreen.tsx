import { useEffect, useState } from 'react'
import { DownloadControl } from './DownloadControl'
import { EpisodeMeta, UnavailableOffline } from './EpisodeRow'
import { ChevronLeftIcon, PlayIcon } from './Icons'
import { type ListeningStore, useEpisodeStates } from './listening'
import type { DataApi, DownloadState, Episode } from './services'
import { ShowNotes, type ShowNotesState } from './ShowNotes'
import { TranscriptView } from './Transcript'
import { useTranscript } from './useTranscript'

/** One episode: its title, podcast, date and duration, buttons to play and download it, its show notes, and its transcript if it has one. */
export function EpisodeScreen({
  data,
  episode,
  podcastTitle,
  listening,
  backLabel,
  onBack,
  onPlay,
  onSeek,
  download,
  onDownload,
  unavailable,
}: {
  data: Pick<DataApi, 'getShowNotes' | 'getTranscript'>
  episode: Episode
  podcastTitle: string | undefined
  listening: ListeningStore
  /** Where going back leads, as the back button shows it. */
  backLabel: string
  onBack: () => void
  onPlay: (episode: Episode) => void
  onSeek: (episode: Episode, seconds: number) => void
  download: DownloadState
  onDownload: (episode: Episode) => void
  /** It can't play now: the device is offline and it is not downloaded. */
  unavailable: boolean
}) {
  const [notes, setNotes] = useState<ShowNotesState>({ status: 'loading' })
  // Wait for the listening state, so playing from here still resumes.
  const statesStatus = useEpisodeStates(listening, episode.podcastId)
  const transcript = useTranscript(data, episode.id)
  // Kept here, not in the transcript's card, which goes when another pill is chosen.
  const [transcriptSearch, setTranscriptSearch] = useState('')
  const seekDisabled = statesStatus === 'loading' || unavailable
  const seek = (seconds: number) => onSeek(episode, seconds)

  useEffect(() => {
    let cancelled = false
    data.getShowNotes(episode.id).then(
      (loaded) => cancelled || setNotes({ status: 'loaded', notes: loaded }),
      () => cancelled || setNotes({ status: 'failed' }),
    )
    return () => {
      cancelled = true
    }
  }, [data, episode.id])

  return (
    <main className="episode">
      <nav>
        <button type="button" className="back" onClick={onBack} aria-label={`Back to ${backLabel}`}>
          <ChevronLeftIcon size={18} />
          <span>{backLabel}</span>
        </button>
      </nav>
      <header className="tray">
        <h1>{episode.title}</h1>
        <EpisodeMeta episode={episode} podcastTitle={podcastTitle} />
        <button
          type="button"
          className="primary episode-play"
          onClick={() => onPlay(episode)}
          disabled={statesStatus === 'loading' || unavailable}
        >
          <PlayIcon size={18} />
          Play
        </button>
        {unavailable && <UnavailableOffline />}
        <DownloadControl download={download} onDownload={() => onDownload(episode)} />
      </header>
      {statesStatus === 'failed' && <p role="alert">Couldn’t load what you’ve played.</p>}
      <ShowNotes
        notes={notes}
        onSeek={seek}
        seekDisabled={seekDisabled}
        transcript={
          episode.hasTranscript ? (
            <TranscriptView
              transcript={transcript.state}
              search={transcriptSearch}
              onSearch={setTranscriptSearch}
              onRetry={transcript.load} onSeek={seek} seekDisabled={seekDisabled} />
          ) : null
        }
        onChooseTranscript={transcript.load}
      />
    </main>
  )
}
