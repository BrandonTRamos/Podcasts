import type { Ref } from 'react'
import { OrderIcon } from './Icons'
import type { AdFree, PreparedEpisodes } from './preparedEpisodes'
import type { ListeningStore } from './listening'
import { MoreActions } from './MoreActions'
import type { Downloads, DownloadState, Episode } from './services'

/** An episode's menu, behind its button: in a list's row, and on the episode's page. */
export function EpisodeMenu({
  episode,
  played,
  adFree,
  request,
  unavailable,
  download,
  listening,
  downloads,
  onPlayFromHere,
  onPlayOriginal,
  onOpen,
  openRef,
}: {
  episode: Episode
  played: boolean
  adFree?: AdFree
  request?: PreparedEpisodes['request']
  /** It can't be started, as the device is offline and it isn't downloaded. */
  unavailable: boolean
  download: DownloadState
  listening: ListeningStore
  downloads: Downloads
  onPlayFromHere: (episode: Episode) => void
  onPlayOriginal?: (episode: Episode) => void
  /** Opens its show notes. Left out on the episode's page, which shows them. */
  onOpen?: () => void
  /** As in `MoreActions`. */
  openRef?: Ref<() => void>
}) {
  const togglePlayed = () =>
    listening.update(episode.id, episode.podcastId, played ? { played: false, positionSeconds: 0 } : { played: true })
  return (
    <MoreActions label={`More actions for ${episode.title}`} openRef={openRef}>
      {!unavailable && (
        <button type="button" className="play-from-here" onClick={() => onPlayFromHere(episode)}>
          <OrderIcon />
          Play from here
        </button>
      )}
      <PlayOriginalButton episode={episode} onPlayOriginal={onPlayOriginal} />
      <RemovalButton episode={episode} status={adFree} request={request} />
      {onOpen && (
        <button type="button" onClick={onOpen}>
          View show notes
        </button>
      )}
      <button type="button" onClick={togglePlayed}>
        {played ? 'Mark unplayed' : 'Mark played'}
      </button>
      <button type="button" onClick={() => listening.enqueue(episode, 'next')}>
        Play next
      </button>
      <button type="button" onClick={() => listening.enqueue(episode, 'last')}>
        Add to queue
      </button>
      {download.status === 'none' && (
        <button type="button" onClick={() => downloads.download(episode)}>
          Download
        </button>
      )}
    </MoreActions>
  )
}

export function PlayOriginalButton({ episode, onPlayOriginal }: { episode: Episode; onPlayOriginal?: (episode: Episode) => void }) {
  return onPlayOriginal ? (
    <button type="button" onClick={() => onPlayOriginal(episode)}>
      Play Original
    </button>
  ) : null
}

export function RemovalButton({ episode, status, request }: {
  episode: Episode; status?: AdFree; request?: PreparedEpisodes['request']
}) {
  if (!request || !episode.publishedAt || (status && status !== 'failed' && status !== 'unavailable')) return null
  return (
    <button type="button" onClick={() => request(episode.id)}>
      {status ? 'Retry ad removal' : 'Remove ads'}
    </button>
  )
}
