import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { cachedEpisodeOrder, copiedSequence, loadEpisodeOrder, type OrderedEpisode, watchNewReleases } from './episodeOrder'
import { formatClock } from './format'
import type { DataApi, Device, Episode, PlayableEpisode, Player, Podcast } from './services'

type PodcastLookup = (id: string) => Podcast | undefined

interface OrderSources {
  data: DataApi
  device: Device
  online: boolean
  player: Player
  toPlayable: (episode: OrderedEpisode) => PlayableEpisode
}

function requestedStart(player: Player, episode: Episode) {
  const state = player.getState()
  const active = state.episode && state.episode.podcastId === episode.podcastId && state.mode.kind === 'sequence'
  const saved = player.sequencePlace(episode.podcastId)
  const selection = player.selection()
  // Ordinary progress on an active sequence can continue while the feed
  // loads. For inactive shows, also check the saved decision on each read.
  const current = () => selection === player.selection() &&
    (active || player.sequencePlace(episode.podcastId)?.at === saved?.at)
  return { episode, selection, current }
}

/**
 * Starts Sequential playback from an episode the listener chose: asks first if
 * it would replace a saved place, then finds the episodes that follow.
 */
export function usePlayFromHere({ data, device, online, player, toPlayable }: OrderSources) {
  const [replacement, setReplacement] = useState<{ episode: Episode; detail: string } | null>(null)
  const [startFrom, setStartFrom] = useState<ReturnType<typeof requestedStart> | null>(null)
  const [orderFailed, setOrderFailed] = useState(false)
  useEffect(() => {
    if (!startFrom || orderFailed) return
    const cancel = loadEpisodeOrder(data, device.storage, startFrom.episode, online, {
      next(following) {
        setStartFrom(null)
        if (startFrom.current()) player.playInOrder(toPlayable(startFrom.episode), following.map(toPlayable), startFrom.selection)
      },
      error() {
        setOrderFailed(true)
      },
    })
    // Lock-screen Next can supersede a lookup without passing through an app action.
    const unsubscribe = player.subscribe(() => {
      if (!startFrom.current()) {
        cancel()
        setStartFrom(null)
      }
    })
    return () => {
      unsubscribe()
      cancel()
    }
  }, [data, device, online, orderFailed, player, startFrom, toPlayable])

  const playFromHere = useCallback((episode: Episode) => {
    // An advance can reach the player before the journal read reaches the card.
    const current = player.getState()
    const live = current.episode && current.episode.podcastId === episode.podcastId && current.mode.kind === 'sequence'
      ? { episodeId: current.episode.id, title: current.episode.title, position: current.position } : undefined
    const saved = live ?? player.sequencePlace(episode.podcastId)
    if (saved && saved.episodeId !== episode.id) {
      const title = live?.title ?? cachedEpisodeOrder(device.storage, episode.podcastId)?.find(e => e.id === saved.episodeId)?.title
      const where = title ? ` in ${title}` : ''
      setReplacement({
        episode,
        detail: `This replaces your saved place${where} at ${formatClock(saved.position)}. ${episode.title} will start at 0:00.`,
      })
      return
    }
    setOrderFailed(false)
    setStartFrom(requestedStart(player, episode))
  }, [device.storage, player])

  /** Gives up the start under way: the listener chose something else. */
  const cancelStart = useCallback(() => {
    setStartFrom(null)
    setOrderFailed(false)
  }, [])

  /** Gives up the start under way if it is of this podcast. */
  function cancelStartOf(podcastId: string) {
    setStartFrom(start => start?.episode.podcastId === podcastId ? null : start)
  }

  return {
    startFrom,
    orderFailed,
    replacement,
    playFromHere,
    confirmReplacement(episode: Episode) {
      setReplacement(null)
      setOrderFailed(false)
      setStartFrom(requestedStart(player, episode))
    },
    dismissReplacement: () => setReplacement(null),
    retryStart: () => setOrderFailed(false),
    cancelStart,
    cancelStartOf,
    /** The listener no longer subscribes to the podcast, so nothing of it is to start. */
    subscriptionEnded(podcastId: string) {
      cancelStartOf(podcastId)
      setReplacement(choice => choice?.episode.podcastId === podcastId ? null : choice)
    },
  }
}

/** The saved place in the open podcast's order, and what follows it. Also gives the player back an order it has lost. */
export function usePlaceInOrder({
  data, device, online, player, toPlayable, toPlayableFor, podcastById, showId, lastFetchedAt, starting, missingOrder, setMissingOrder,
}: OrderSources & {
  toPlayableFor: (episode: OrderedEpisode, lookup: PodcastLookup) => PlayableEpisode
  podcastById: PodcastLookup
  /** The podcast whose screen is open. */
  showId: string | undefined
  lastFetchedAt: string | null | undefined
  /** An episode the listener chose is on its way to starting. */
  starting: boolean
  /** The podcast whose order the player is missing, while nothing is loaded. */
  missingOrder: string | undefined
  setMissingOrder: (podcastId: undefined) => void
}) {
  const place = useSyncExternalStore(player.subscribe, () => showId ? player.sequencePlace(showId) : undefined)
  // A locked advance can outlive both the page and its full-order cache.
  // Recover independently of navigation. Never substitute an ordinary cue.
  const restorePlace = useSyncExternalStore(player.subscribe, () => missingOrder ? player.sequencePlace(missingOrder) : undefined)
  const [releases, setReleases] = useState<{ after: typeof place; checkpoint: OrderedEpisode; episodes: OrderedEpisode[] }>()
  const [retries, setRetries] = useState(0)
  const [unavailable, setUnavailable] = useState<{ after: typeof place; saved?: Episode }>()
  useEffect(() => {
    if (!missingOrder || !restorePlace || !online || starting) return
    return watchNewReleases(data, device.storage, missingOrder, restorePlace.episodeId, (episodes, current) => {
      setReleases({ after: restorePlace, episodes, checkpoint: current })
      player.restoreInOrder(toPlayable(current), episodes.map(toPlayable))
      setMissingOrder(undefined)
    }, saved => setUnavailable({ after: restorePlace, saved }))
  }, [missingOrder, restorePlace, starting, online, data, device, player, toPlayable, retries, setMissingOrder])
  useEffect(() => {
    if (!online || !showId || !place || starting || showId === missingOrder) return
    if (place.sequenceState !== 'caughtUp' && copiedSequence(device.storage, showId, place.episodeId)) return
    // Only a complete lookup may replace the cached offer. Refresh never selects audio.
    return watchNewReleases(data, device.storage, showId, place.episodeId, (episodes, current) => {
      setReleases({ after: place, episodes, checkpoint: current })
    }, saved => setUnavailable({ after: place, saved }))
  }, [data, device, online, showId, place, lastFetchedAt, starting, retries, missingOrder])
  const sequence = useMemo(() => {
    if (!showId || !place || place.sequenceState === 'cleared') return
    const copied = copiedSequence(device.storage, showId, place.episodeId)
    if (place.sequenceState === 'caughtUp') {
      const available = releases?.after === place
        ? releases.episodes.map((episode) => toPlayableFor(episode, podcastById))
        : copied?.following
      if (!available?.length) return
      return { episode: available[0], following: available.slice(1), position: 0, newRelease: true }
    }
    // A fresh phone may have no room for the complete order on disk.
    if (releases?.after === place) {
      return {
        episode: toPlayableFor(releases.checkpoint, podcastById),
        following: releases.episodes.map((episode) => toPlayableFor(episode, podcastById)),
        position: place.position,
      }
    }
    return copied && { ...copied, position: place.position }
  }, [showId, place, device.storage, releases, toPlayableFor, podcastById])
  const retryOrder = () => setRetries(n => n + 1)
  const unavailablePlace = place && place.sequenceState !== 'caughtUp' && (unavailable?.after === place || !online)
    ? {
        episode: (unavailable?.after === place && unavailable.saved) || { title: 'Saved episode', durationSeconds: null },
        position: place.position,
        retry: retryOrder,
      }
    : undefined

  return {
    sequence,
    unavailablePlace,
    /** A place whose order the player still lacks and can't get, unless the open podcast's own screen says so. */
    lostPlace: restorePlace && missingOrder !== showId && (!online || unavailable?.after === restorePlace) ? restorePlace : undefined,
    retryOrder,
  }
}
