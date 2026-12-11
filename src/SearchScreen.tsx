import { type FormEvent, type MouseEvent, useEffect } from 'react'
import { Artwork } from './LibraryScreen'
import {
  directorySubscribeErrors,
  type PodcastSearchController,
  type SearchListing,
} from './podcastSearch'
import { DIRECTORY_GENRES, type DataApi, type DirectoryGenre, type DirectoryPodcast, type Podcast } from './services'
import type { LoadState } from './SignedInApp'
import { failureMessage, useSubscribe } from './subscribing'

const genreNames: Record<DirectoryGenre, string> = {
  arts: 'Arts',
  business: 'Business',
  comedy: 'Comedy',
  education: 'Education',
  fiction: 'Fiction',
  government: 'Government',
  healthFitness: 'Health & Fitness',
  history: 'History',
  kidsFamily: 'Kids & Family',
  leisure: 'Leisure',
  music: 'Music',
  news: 'News',
  religionSpirituality: 'Religion & Spirituality',
  science: 'Science',
  societyCulture: 'Society & Culture',
  sports: 'Sports',
  technology: 'Technology',
  trueCrime: 'True Crime',
  tvFilm: 'TV & Film',
}

/** What each kind of listing says while it loads, when it fails, and over its results. */
function wording(listing: SearchListing) {
  if (listing.kind === 'search') {
    return {
      loading: 'Searching…',
      offline: 'Couldn’t search. Check your connection and try again.',
      empty: `No podcasts found for “${listing.term}”.`,
      results: 'Search results',
    }
  }
  return {
    loading: 'Loading top shows…',
    offline: 'Couldn’t load the top shows. Check your connection and try again.',
    empty: 'No top shows to list right now.',
    results: listing.genre ? `Top shows in ${genreNames[listing.genre]}` : 'Top shows',
  }
}

/**
 * Finds podcasts in the public directory, to preview or subscribe to in one tap:
 * by browsing its top shows, over all or in one genre, or by searching by name.
 */
export function SearchScreen({
  data,
  podcasts,
  search,
  onOpenPodcast,
  onOpenPreview,
}: {
  data: DataApi
  podcasts: LoadState<Podcast>
  search: PodcastSearchController
  onOpenPodcast: (podcastId: string) => void
  onOpenPreview: (podcast: DirectoryPodcast) => void
}) {
  const { term, shown, subscribedByFeedUrl, ensureLoaded, submit, updateTerm, browse, markSubscribed } = search

  // Load the initial top-shows chart once; revisiting Search keeps whatever was showing.
  useEffect(() => {
    ensureLoaded()
  }, [ensureLoaded])

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    submit()
  }

  /** Whether the podcast is in the library: when the library has loaded, it is the judge. */
  const inLibrary = (podcastId: string) =>
    podcasts.status !== 'loaded' || podcasts.items.some((podcast) => podcast.id === podcastId)

  const { listing, load } = shown
  const words = wording(listing)
  const found = load.status === 'done' && load.result.outcome === 'found' ? load.result.podcasts : null
  const browsing = (chart: DirectoryGenre | null) => listing.kind === 'chart' && listing.genre === chart

  return (
    <main className="search">
      <div className="tray">
        <h1>Search</h1>
        <form className="search-form" role="search" onSubmit={handleSubmit}>
          <label>
            Podcast name
            <input type="search" autoComplete="off" value={term} onChange={(e) => updateTerm(e.target.value)} />
          </label>
          <button type="submit" className="primary" disabled={listing.kind === 'search' && load.status === 'loading'}>
            Search
          </button>
        </form>
        <div className="genres" role="group" aria-label="Top shows by genre">
          <button type="button" aria-pressed={browsing(null)} onClick={() => browse(null)}>
            Top shows
          </button>
          {DIRECTORY_GENRES.map((each) => (
            <button key={each} type="button" aria-pressed={browsing(each)} onClick={() => browse(each)}>
              {genreNames[each]}
            </button>
          ))}
        </div>
      </div>
      {load.status === 'loading' && <p role="status">{words.loading}</p>}
      {load.status === 'offline' && <p role="alert">{words.offline}</p>}
      {load.status === 'done' && load.result.outcome === 'directoryUnavailable' && (
        <p role="alert">Couldn’t reach the podcast directory. Try again later.</p>
      )}
      {found?.length === 0 && <p role="status">{words.empty}</p>}
      {found && found.length > 0 && (
        <ul key={shown.number} className="search-results tray results-enter" aria-label={words.results}>
          {found.map((result) => (
            <SearchResult
              key={`${shown.number} ${result.feedUrl}`}
              data={data}
              result={result}
              subscribedId={subscribedByFeedUrl[result.feedUrl] ?? null}
              inLibrary={inLibrary}
              onSubscribed={markSubscribed}
              onOpenPodcast={onOpenPodcast}
              onOpenPreview={onOpenPreview}
            />
          ))}
        </ul>
      )}
    </main>
  )
}

function SearchResult({
  data,
  result,
  subscribedId,
  inLibrary,
  onSubscribed,
  onOpenPodcast,
  onOpenPreview,
}: {
  data: DataApi
  result: DirectoryPodcast
  subscribedId: string | null
  inLibrary: (podcastId: string) => boolean
  onSubscribed: (feedUrl: string, podcastId: string) => void
  onOpenPodcast: (podcastId: string) => void
  onOpenPreview: (podcast: DirectoryPodcast) => void
}) {
  const { state, busy, subscribe } = useSubscribe(data)
  const subscribedNow = state?.status === 'subscribed' || state?.status === 'alreadySubscribed' ? state.podcastId : null

  useEffect(() => {
    if (subscribedNow) onSubscribed(result.feedUrl, subscribedNow)
  }, [subscribedNow, result.feedUrl, onSubscribed])

  const knownId = subscribedNow ?? subscribedId ?? result.podcastId
  const podcastId = knownId && inLibrary(knownId) ? knownId : null
  const error = failureMessage(state, directorySubscribeErrors)

  function open() {
    if (podcastId) onOpenPodcast(podcastId)
    else onOpenPreview(result)
  }

  function handleCardClick(event: MouseEvent<HTMLLIElement>) {
    if ((event.target as HTMLElement).closest('button, a')) return
    open()
  }

  return (
    <li className="search-result" onClick={handleCardClick}>
      <Artwork url={result.artworkUrl} />
      <h2>
        <button type="button" className="plain search-result-open" onClick={open}>
          {result.title}
        </button>
      </h2>
      {result.author && <p className="podcast-author">{result.author}</p>}
      <div className="search-result-action">
        {podcastId ? (
          <span>Subscribed</span>
        ) : busy ? (
          <span role="status">Subscribing…</span>
        ) : (
          <button type="button" className="primary" onClick={() => void subscribe(result.feedUrl)}>
            Subscribe
          </button>
        )}
      </div>
      {error && !podcastId && <p role="alert">{error}</p>}
    </li>
  )
}
