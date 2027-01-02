import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { DownloadControl } from './DownloadControl'
import { EpisodeMenu } from './EpisodeMenu'
import { type EpisodeActions, EpisodeMeta, UnavailableOffline } from './EpisodeRow'
import { heardOf } from './episodes'
import { adFreeStatus } from './preparedEpisodes'
import { PodcastArtwork, BackButton } from './ScreenHeader'
import { PlayIcon } from './Icons'
import type { DataApi, Episode } from './services'
import { ShowNotes, type ShowNotesState } from './ShowNotes'
import { TranscriptView } from './Transcript'
import { useTranscript } from './useTranscript'

/** One episode: its menu, its title, podcast, date and duration, buttons to play and download it, its show notes, and its transcript if it has one. */
export function EpisodeScreen({
  data,
  episode,
  podcastTitle,
  artworkUrl,
  actions,
  backLabel,
  onBack,
  onSeek,
  preview,
}: {
  data: Pick<DataApi, 'getShowNotes' | 'getTranscript'>
  episode: Episode
  podcastTitle: string | undefined
  artworkUrl: string | null
  actions: EpisodeActions
  /** Where going back leads, as the back button shows it. */
  backLabel: string
  onBack: () => void
  onSeek: (episode: Episode, seconds: number) => void
  /** Present for a preview episode: uses in-memory show notes with no backend lookup, listening-state wait, download, or transcript. */
  preview?: { showNotes: string | null }
}) {
  const { listening, downloads, online, onPlay, onPlayFromHere, onPlayOriginal } = actions
  const isPreview = preview !== undefined
  const download = useSyncExternalStore(downloads.subscribe, () => (isPreview ? undefined : downloads.get(episode.id)))
  const adFree = download && adFreeStatus(actions.prepared, episode.id, download)
  const unavailable = !online && download?.status !== 'downloaded'
  const [notes, setNotes] = useState<ShowNotesState>({ status: 'loading' })
  // Wait for the listening state on library episodes, so playing from here still resumes.
  const watchedPodcastId = isPreview ? null : episode.podcastId
  useEffect(() => (watchedPodcastId === null ? undefined : listening.watch(watchedPodcastId)), [listening, watchedPodcastId])
  const statesStatus = useSyncExternalStore(listening.subscribe, () =>
    watchedPodcastId === null ? 'loaded' : listening.status(watchedPodcastId),
  )
  const played = useSyncExternalStore(listening.subscribe, () => listening.get(episode.id)?.played ?? false)
  const amount = useSyncExternalStore(listening.subscribe, () => heardOf(episode, listening.get(episode.id)).amount)
  const transcript = useTranscript(data, episode.id)
  // Kept here, not in the transcript's card, which goes when another section is chosen.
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
      <BackButton label={backLabel} onBack={onBack}>
        {download && (
          <EpisodeMenu
            episode={episode}
            podcastTitle={podcastTitle}
            artworkUrl={artworkUrl}
            amount={amount}
            played={played}
            adFree={adFree}
            request={actions.prepared?.request}
            unavailable={unavailable}
            download={download}
            listening={listening}
            downloads={downloads}
            onPlayFromHere={onPlayFromHere}
            onPlayOriginal={onPlayOriginal}
          />
        )}
      </BackButton>
      <header className="tray">
        <div className="cover-heading">
          <PodcastArtwork podcastId={episode.podcastId} title={podcastTitle} url={artworkUrl} size="large" />
          <div>
            <h1>{episode.title}</h1>
            <EpisodeMeta episode={episode} podcastTitle={podcastTitle}
              adFree={adFree} />
          </div>
        </div>
        <div className="episode-actions">
          <button type="button" className="primary" onClick={() => onPlay(episode)} disabled={seekDisabled}>
            <PlayIcon size={18} />
            Play
          </button>
          {download && <DownloadControl download={download} onDownload={() => downloads.download(episode)} />}
        </div>
        {unavailable && <UnavailableOffline />}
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
