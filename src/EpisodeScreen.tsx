import { useCallback, useEffect, useState } from 'react'
import { DownloadControl } from './DownloadControl'
import { useDownloadUpdates } from './downloads'
import { type EpisodeActions, EpisodeMeta, UnavailableOffline } from './EpisodeRow'
import { BackButton } from './ScreenHeader'
import { PlayIcon } from './Icons'
import { useEpisodeStates } from './listening'
import type { DataApi, Episode } from './services'
import { ShowNotes, type ShowNotesState } from './ShowNotes'
import { TranscriptView } from './Transcript'
import { useTranscript } from './useTranscript'

/** One episode: its title, podcast, date and duration, buttons to play and download it, its show notes, and its transcript if it has one. */
export function EpisodeScreen({
  data,
  episode,
  podcastTitle,
  actions,
  backLabel,
  onBack,
  onSeek,
  preview,
}: {
  data: Pick<DataApi, 'getShowNotes' | 'getTranscript'>
  episode: Episode
  podcastTitle: string | undefined
  actions: EpisodeActions
  /** Where going back leads, as the back button shows it. */
  backLabel: string
  onBack: () => void
  onSeek: (episode: Episode, seconds: number) => void
  /** Present for a preview episode: uses in-memory show notes with no backend lookup, listening-state wait, download, or transcript. */
  preview?: { showNotes: string | null }
}) {
  const { listening, downloads, online, onPlay } = actions
  useDownloadUpdates(downloads)
  const isPreview = preview !== undefined
  const download = isPreview ? undefined : downloads.get(episode.id)
  const unavailable = !online && download?.status !== 'downloaded'
  const [notes, setNotes] = useState<ShowNotesState>({ status: 'loading' })
  // Wait for the listening state on library episodes, so playing from here still resumes.
  const observedStates = useEpisodeStates(listening, isPreview ? null : episode.podcastId)
  const statesStatus = isPreview ? 'loaded' : observedStates
  const transcript = useTranscript(data, episode.id)
  // Kept here, not in the transcript's card, which goes when another pill is chosen.
  const [transcriptSearch, setTranscriptSearch] = useState('')
  const seekDisabled = statesStatus === 'loading' || unavailable
  const seek = useCallback((seconds: number) => onSeek(episode, seconds), [episode, onSeek])

  useEffect(() => {
    if (isPreview) return
    let cancelled = false
    data.getShowNotes(episode.id).then(
      (loaded) => cancelled || setNotes({ status: 'loaded', notes: loaded }),
      () => cancelled || setNotes({ status: 'failed' }),
    )
    return () => {
      cancelled = true
    }
  }, [data, episode.id, isPreview])

  const shownNotes: ShowNotesState = preview ? { status: 'loaded', notes: preview.showNotes } : notes

  return (
    <main className="episode">
      <BackButton label={backLabel} onBack={onBack} />
      <header className="tray">
        <h1>{episode.title}</h1>
        <EpisodeMeta episode={episode} podcastTitle={podcastTitle} />
        <button
          type="button"
          className="primary episode-play"
          onClick={() => onPlay(episode)}
          disabled={seekDisabled}
        >
          <PlayIcon size={18} />
          Play
        </button>
        {unavailable && <UnavailableOffline />}
        {download && <DownloadControl download={download} onDownload={() => downloads.download(episode)} />}
      </header>
      {statesStatus === 'failed' && <p role="alert">Couldn’t load what you’ve played.</p>}
      <ShowNotes
        notes={shownNotes}
        onSeek={seek}
        seekDisabled={seekDisabled}
        transcript={
          !isPreview && episode.hasTranscript ? (
            <TranscriptView
              transcript={transcript.state}
              search={transcriptSearch}
              onSearch={setTranscriptSearch}
              onRetry={transcript.load}
              onSeek={seek}
              seekDisabled={seekDisabled}
            />
          ) : null
        }
        onChooseTranscript={transcript.load}
      />
    </main>
  )
}
