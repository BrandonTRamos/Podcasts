import { type ListeningStore, resumePosition } from './listening'
import type { Downloads, Episode, PlayableEpisode, Player, UpcomingEpisode } from './services'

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
  downloads: Pick<Downloads, 'localCopy' | 'subscribeFiles'>,
  toPlayable: (episode: Episode) => PlayableEpisode,
): { stop: () => void; refresh: () => void } {
  /** The queue as last told. Most changes to either store leave it as it was. */
  let told: UpcomingEpisode[] | null = null
  function tell() {
    const upcoming = listening.queue().map(
      (episode): UpcomingEpisode => ({
        episode: toPlayable(episode),
        startAt: resumePosition(listening.get(episode.id)) ?? 0,
        localCopy: downloads.localCopy(episode.id),
      }),
    )
    if (told !== null && sameUpcoming(told, upcoming)) return
    told = upcoming
    player.setUpcoming(upcoming)
  }
  tell()
  const stopFollowing = [listening.subscribe(tell), downloads.subscribeFiles(tell)]
  return {
    stop: () => stopFollowing.forEach((stop) => stop()),
    refresh: tell,
  }
}

function sameRecord(a: object, b: object): boolean {
  if (a === b) return true
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  const recA = a as Record<string, unknown>
  const recB = b as Record<string, unknown>
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i]
    if (!Object.hasOwn(recB, key) || recA[key] !== recB[key]) return false
  }
  return true
}

function sameUpcoming(a: UpcomingEpisode[], b: UpcomingEpisode[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const left = a[i]
    const right = b[i]
    if (left.startAt !== right.startAt || left.localCopy !== right.localCopy) return false
    if (!sameRecord(left.episode, right.episode)) return false
  }
  return true
}
