import { type ListeningStore, resumePosition } from './listening'
import type { DownloadsService, Episode, PlayableEpisode, Player, UpcomingEpisode } from './services'

/**
 * Tells the player the upcoming queue now, and again whenever it changes: an
 * episode joins, leaves or moves, here or on another device, or where one
 * starts from, its stored copy or its details change. The player must be
 * connected already.
 *
 * Follows the queue and the downloads themselves, not React, and tells the
 * player within each change, so what it was last told is never behind, even
 * while the app is hidden. Returns a function that stops it.
 */
export function tellUpcoming(
  player: Pick<Player, 'setUpcoming'>,
  listening: Pick<ListeningStore, 'queue' | 'get' | 'subscribe'>,
  downloads: Pick<DownloadsService, 'localCopy' | 'subscribe'>,
  toPlayable: (episode: Episode) => PlayableEpisode,
): () => void {
  /** The queue as last told. Most changes to either store leave it as it was. */
  let told: string | null = null
  function tell() {
    const upcoming = listening.queue().map(
      (episode): UpcomingEpisode => ({
        episode: toPlayable(episode),
        startAt: resumePosition(listening.get(episode.id)) ?? 0,
        localCopy: downloads.localCopy(episode.id),
      }),
    )
    const telling = JSON.stringify(upcoming)
    if (telling === told) return
    told = telling
    player.setUpcoming(upcoming)
  }
  tell()
  const stopFollowing = [listening.subscribe(tell), downloads.subscribe(tell)]
  return () => stopFollowing.forEach((stop) => stop())
}
