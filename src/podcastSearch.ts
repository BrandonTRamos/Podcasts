import { useCallback, useEffect, useRef, useState } from 'react'
import type { DataApi, DirectoryGenre, PodcastSearch } from './services'
import type { SubscribeFailure } from './subscribing'

/** What the search screen lists: one of the directory's charts (null: all podcasts), or what a search found. */
export type SearchListing = { kind: 'chart'; genre: DirectoryGenre | null } | { kind: 'search'; term: string }

export interface ShownSearch {
  listing: SearchListing
  /** Counts the listings asked for, so each one's results start afresh. */
  number: number
  load:
    | { status: 'loading' }
    | { status: 'done'; result: PodcastSearch }
    /** The call itself failed. */
    | { status: 'offline' }
}

/** Shared subscribe error wording for directory shows (Search cards and podcast previews). */
export const directorySubscribeErrors: Record<SubscribeFailure, string> = {
  invalidUrl: 'The directory gave this show a feed that doesn’t work.',
  unreachable: 'Couldn’t reach that feed. Try again later.',
  notAFeed: 'The directory gave this show a feed that doesn’t work.',
  failed: 'Couldn’t subscribe. Try again.',
  offline: 'Couldn’t subscribe. Check your connection and try again.',
  lost: 'Couldn’t check on the subscription. Reload to see if it was added.',
}

const INITIAL_SHOWN: ShownSearch = {
  listing: { kind: 'chart', genre: null },
  number: 0,
  load: { status: 'loading' },
}

/**
 * Holds Search screen state above the screen so navigating to a preview,
 * a subscribed podcast, or an episode—and returning—keeps the query, genre,
 * results, and newly subscribed shows without re-fetching.
 */
export function usePodcastSearch(data: Pick<DataApi, 'topPodcasts' | 'searchPodcasts'>) {
  const [term, setTerm] = useState('')
  /** The chart last browsed, shown again when a search is cleared. */
  const [genre, setGenre] = useState<DirectoryGenre | null>(null)
  const [shown, setShown] = useState<ShownSearch>(INITIAL_SHOWN)
  /** Feed URLs subscribed during this session → their library podcast IDs. */
  const [subscribedByFeedUrl, setSubscribedByFeedUrl] = useState<Record<string, string>>({})
  /** The number of the listing last asked for (0 until Search has opened). */
  const latest = useRef(0)
  // Read when a listing is asked for, so a fresh copy of the data API doesn't ask again for what is showing.
  const dataRef = useRef(data)
  useEffect(() => {
    dataRef.current = data
  }, [data])

  const show = useCallback(async (listing: SearchListing) => {
    const number = ++latest.current
    setShown({ listing, number, load: { status: 'loading' } })
    let load: ShownSearch['load']
    try {
      const result =
        listing.kind === 'chart'
          ? await dataRef.current.topPodcasts(listing.genre)
          : await dataRef.current.searchPodcasts(listing.term)
      load = { status: 'done', result }
    } catch {
      load = { status: 'offline' }
    }
    // Only the listing last asked for is shown: an earlier one answering late is dropped.
    if (latest.current === number) setShown({ listing, number, load })
  }, [])

  /** Loads the initial top-shows chart the first time Search opens, and never re-fetches on revisit. */
  const ensureLoaded = useCallback(() => {
    if (latest.current === 0) void show({ kind: 'chart', genre: null })
  }, [show])

  const submit = useCallback(() => {
    const wanted = term.trim()
    if (wanted) void show({ kind: 'search', term: wanted })
  }, [term, show])

  const updateTerm = useCallback(
    (next: string) => {
      setTerm(next)
      // Clearing the search goes back to browsing.
      if (!next.trim() && shown.listing.kind === 'search') void show({ kind: 'chart', genre })
    },
    [genre, shown.listing.kind, show],
  )

  /** Browses a chart. Choosing the one showing loads it again. */
  const browse = useCallback(
    (next: DirectoryGenre | null) => {
      setGenre(next)
      setTerm('')
      void show({ kind: 'chart', genre: next })
    },
    [show],
  )

  const markSubscribed = useCallback((feedUrl: string, podcastId: string) => {
    setSubscribedByFeedUrl((current) =>
      current[feedUrl] === podcastId ? current : { ...current, [feedUrl]: podcastId },
    )
  }, [])

  const forgetSubscribedPodcast = useCallback((podcastId: string) => {
    setSubscribedByFeedUrl((current) => {
      const entries = Object.entries(current).filter(([, id]) => id !== podcastId)
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries)
    })
  }, [])

  return {
    term,
    genre,
    shown,
    subscribedByFeedUrl,
    ensureLoaded,
    submit,
    updateTerm,
    browse,
    markSubscribed,
    forgetSubscribedPodcast,
  }
}

export type PodcastSearchController = ReturnType<typeof usePodcastSearch>
