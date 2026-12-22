import { useEffect, useState } from 'react'
import { type ListeningStore, resumePosition } from './listening'
import { hasStrings, readJson, writeJson } from './localCopy'
import { type DeviceStorage, isPreviewEpisode, type PlayableEpisode, type Player, type PlayerState } from './services'

/** Where the episode last loaded in the player is kept, for the next launch to have it ready. */
const LAST_EPISODE_KEY = 'lastEpisode'

/** The episode last loaded on this device, if one is kept and looks whole. */
export function storedLastEpisode(storage: DeviceStorage): PlayableEpisode | undefined {
  const episode = readJson<PlayableEpisode>(storage, LAST_EPISODE_KEY)
  return hasStrings(episode, 'id', 'podcastId', 'title', 'enclosureUrl') && !isPreviewEpisode(episode) ? episode : undefined
}

export function forgetLastEpisode(storage: DeviceStorage) {
  storage.remove(LAST_EPISODE_KEY)
}

/** Has the last launch's episode ready in the player, and keeps the one now loaded for the next launch. */
export function useLastEpisode({ player, listening, storage, trackedLoaded, book, bookLoaded }: {
  player: Player
  listening: ListeningStore
  storage: DeviceStorage
  /** The episode loaded, unless it is a preview's. */
  trackedLoaded: PlayableEpisode | null
  book: PlayerState['book']
  /** This launch goes back to an audiobook, which native code has ready. */
  bookLoaded: boolean | undefined
}) {
  // The episode loaded when the app last closed is ready to play again, paused
  // where the listener left it, its file already loaded so it starts at once.
  const [lastEpisode] = useState(() => bookLoaded ? undefined : storedLastEpisode(storage))
  useEffect(() => {
    if (lastEpisode) player.cue(lastEpisode, resumePosition(listening.get(lastEpisode.id)) ?? 0)
  }, [player, listening, lastEpisode])
  useEffect(() => {
    if (trackedLoaded) writeJson(storage, LAST_EPISODE_KEY, trackedLoaded)
    else if (book) forgetLastEpisode(storage)
  }, [storage, trackedLoaded, book])
}
