import { useEffect, useRef, useState } from 'react'
import { EpisodeCard, EpisodeRowMain } from './EpisodeRow'
import { EmptyState } from './EmptyState'
import { Loading } from './Loading'
import { BackButton, PodcastHeading } from './ScreenHeader'
import { directorySubscribeErrors } from './podcastSearch'
import type { PreviewEpisodeContext } from './previewSession'
import type { DataApi, DirectoryPodcast, PodcastPreview, PreviewEpisode } from './services'
import { ShowDescription } from './ShowDescription'
import { failureMessage, useSubscribe } from './subscribing'

type PreviewFailure = 'offline' | 'unreachable' | 'invalidUrl' | 'notAFeed'

type PreviewLoad =
  | { status: 'loading' }
  | { status: 'loaded'; preview: PodcastPreview }
  | { status: 'failed'; reason: PreviewFailure }

const previewFailureMessages: Record<PreviewFailure, string> = {
  offline: 'You’re offline. Check your connection and try again.',
  unreachable: 'Couldn’t load this podcast. Check your connection and try again.',
  invalidUrl: 'The directory gave this show a feed that doesn’t work.',
  notAFeed: 'The directory gave this show a feed that doesn’t work.',
}

/**
 * A read-only view of an unsubscribed podcast fetched live from its public RSS
 * feed. Shows the directory's artwork, title, author, and Subscribe button
 * immediately while the feed loads, then its sanitised show description and
 * newest 25 episodes.
 */
export function PreviewScreen({
  data,
  podcast,
  online,
  backLabel,
  onBack,
  onSubscribed,
  onOpenEpisode,
  onPlayEpisode,
  onPause,
  isPlaying,
}: {
  data: Pick<DataApi, 'previewPodcast' | 'subscribeToFeed' | 'observeSubscribeRequest'>
  podcast: DirectoryPodcast
  online: boolean
  /** Where going back leads, as the back button shows it. */
  backLabel: string
  onBack: () => void
  onSubscribed: (feedUrl: string, podcastId: string) => void
  onOpenEpisode: (episode: PreviewEpisode, context: PreviewEpisodeContext) => void
  onPlayEpisode: (episode: PreviewEpisode, context: PreviewEpisodeContext) => void
  onPause: () => void
  isPlaying: (episodeId: string) => boolean
}) {
  const [settled, setSettled] = useState<{
    feedUrl: string
    attempt: number
    load: Exclude<PreviewLoad, { status: 'loading' }>
  } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const load: PreviewLoad =
    settled && settled.feedUrl === podcast.feedUrl && settled.attempt === attempt
      ? settled.load
      : { status: 'loading' }
  const { state: subscribeState, busy: subscribing, subscribe } = useSubscribe(data)
  const subscribedId =
    subscribeState?.status === 'subscribed' || subscribeState?.status === 'alreadySubscribed'
      ? subscribeState.podcastId
      : null
  const subscribeError = failureMessage(subscribeState, directorySubscribeErrors)
  const reportedSubscribed = useRef<string | null>(null)
  const onlineRef = useRef(online)
  useEffect(() => {
    onlineRef.current = online
  }, [online])

  useEffect(() => {
    if (!subscribedId || reportedSubscribed.current === subscribedId) return
    reportedSubscribed.current = subscribedId
    onSubscribed(podcast.feedUrl, subscribedId)
  }, [subscribedId, podcast.feedUrl, onSubscribed])

  useEffect(() => {
    let cancelled = false
    data
      .previewPodcast(podcast.feedUrl)
      .then((result) => {
        if (cancelled) return
        setSettled({
          feedUrl: podcast.feedUrl,
          attempt,
          load:
            result.outcome === 'found'
              ? { status: 'loaded', preview: result.podcast }
              : { status: 'failed', reason: result.outcome },
        })
      })
      .catch(() => {
        if (cancelled) return
        setSettled({
          feedUrl: podcast.feedUrl,
          attempt,
          load: { status: 'failed', reason: onlineRef.current ? 'unreachable' : 'offline' },
        })
      })
    return () => {
      cancelled = true
    }
  }, [data, podcast.feedUrl, attempt])

  const loaded = load.status === 'loaded' ? load.preview : null
  const title = loaded?.title.trim() || podcast.title
  const author = loaded?.author?.trim() || podcast.author
  const artworkUrl = loaded?.artworkUrl || podcast.artworkUrl
  const episodes = loaded?.episodes ?? null

  return (
    <main className="podcast preview">
      <BackButton label={backLabel} onBack={onBack} />
      <div className="tray">
        <header>
          <PodcastHeading artworkUrl={artworkUrl} title={title} author={author}>
            <div className="preview-subscribe">
              <button
                type="button"
                className="primary"
                disabled={subscribing}
                onClick={() => void subscribe(podcast.feedUrl)}
              >
                {subscribing ? 'Subscribing…' : 'Subscribe'}
              </button>
              {subscribeError && <p role="alert">{subscribeError}</p>}
            </div>
          </PodcastHeading>
        </header>
        {loaded && <ShowDescription description={loaded.description} />}
      </div>
      {load.status === 'loading' && <Loading role="status" shape="rows">Loading episodes…</Loading>}
      {load.status === 'failed' && (
        <div className="preview-error">
          <p role="alert">{previewFailureMessages[load.reason]}</p>
          <button type="button" onClick={() => setAttempt((count) => count + 1)}>
            Retry
          </button>
        </div>
      )}
      {episodes &&
        (episodes.length === 0 ? (
          <EmptyState>No episodes yet.</EmptyState>
        ) : (
          <div className="tray">
            <ol className="episodes" aria-label="Episodes">
              {episodes.map((episode) => {
                const context: PreviewEpisodeContext = { podcastTitle: title, artworkUrl }
                const open = () => onOpenEpisode(episode, context)
                return (
                  <EpisodeCard key={episode.id} className="episode-row" onOpen={open}>
                    <EpisodeRowMain
                      episode={episode}
                      playing={isPlaying(episode.id)}
                      unavailable={!online}
                      onPlay={() => onPlayEpisode(episode, context)}
                      onPause={onPause}
                      onOpen={open}
                    />
                  </EpisodeCard>
                )
              })}
            </ol>
          </div>
        ))}
    </main>
  )
}
