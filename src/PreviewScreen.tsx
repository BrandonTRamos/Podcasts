import { useEffect, useRef, useState } from 'react'
import { EpisodeMeta, ShowNotesButton, UnavailableOffline } from './EpisodeRow'
import { formatDuration } from './format'
import { ChevronLeftIcon, PauseIcon, PlayIcon } from './Icons'
import { Artwork } from './LibraryScreen'
import { directorySubscribeErrors } from './podcastSearch'
import type { DataApi, DirectoryPodcast, PodcastPreview, PreviewEpisode } from './services'
import { ShowDescription } from './ShowDescription'
import { failureMessage, useSubscribe } from './subscribing'

/** Maximum number of recent episodes shown on a podcast preview. */
const PREVIEW_EPISODE_LIMIT = 25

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

export interface PreviewEpisodeContext {
  podcastTitle: string
  artworkUrl: string | null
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
  const title = loaded?.title || podcast.title
  const author = loaded?.author || podcast.author
  const artworkUrl = loaded?.artworkUrl || podcast.artworkUrl
  const episodes = loaded ? loaded.episodes.slice(0, PREVIEW_EPISODE_LIMIT) : null
  const unavailable = !online

  return (
    <main className="podcast preview">
      <nav>
        <button type="button" className="back" onClick={onBack} aria-label="Back to Search">
          <ChevronLeftIcon size={18} />
          <span>Search</span>
        </button>
      </nav>
      <div className="tray">
        <header>
          <Artwork url={artworkUrl} size="large" />
          <div className="podcast-heading">
            <h1>{title}</h1>
            {author && <p className="podcast-author">{author}</p>}
          </div>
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
        </header>
        {loaded && <ShowDescription description={loaded.description} />}
      </div>
      {load.status === 'loading' && <p role="status">Loading episodes…</p>}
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
          <p>No episodes yet.</p>
        ) : (
          <div className="tray">
            <ol className="episodes" aria-label="Episodes">
              {episodes.map((episode) => {
                const context: PreviewEpisodeContext = { podcastTitle: title, artworkUrl }
                return (
                  <li key={episode.id} className="episode-row preview-episode-row">
                    <div className="episode-row-main">
                      <EpisodeMeta episode={episode} withDuration={false} />
                      <h2>
                        <button
                          type="button"
                          className="plain"
                          onClick={() => onPlayEpisode(episode, context)}
                          disabled={unavailable}
                        >
                          {episode.title}
                        </button>
                      </h2>
                      <div className="episode-line">
                        {isPlaying(episode.id) ? (
                          <button type="button" className="play-circle" onClick={onPause} aria-label={`Pause ${episode.title}`}>
                            <PauseIcon size={16} />
                          </button>
                        ) : (
                          // A second way to the title's action for a pointer or a thumb; the title carries it for everyone else.
                          <button
                            type="button"
                            className="play-circle"
                            tabIndex={-1}
                            aria-hidden="true"
                            onClick={() => onPlayEpisode(episode, context)}
                            disabled={unavailable}
                          >
                            <PlayIcon size={16} />
                          </button>
                        )}
                        <ShowNotesButton episode={episode} onOpen={(ep) => onOpenEpisode(ep, context)} />
                        {episode.durationSeconds !== null && <span>{formatDuration(episode.durationSeconds)}</span>}
                      </div>
                      {unavailable && <UnavailableOffline />}
                    </div>
                  </li>
                )
              })}
            </ol>
          </div>
        ))}
    </main>
  )
}
