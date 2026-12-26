import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { newestFirst } from '../amplify/data/latestEpisodes'
import { wordMatcher } from '../amplify/feeds/matchWords'
import { OTHER } from './categories'
import { CategoryPicker } from './CategoryPicker'
import { type EpisodeActions, EpisodeRow } from './EpisodeRow'
import { isStored, useDownloadUpdates } from './downloads'
import { recentlyAdded } from './episodes'
import { Loading } from './Loading'
import { useNewEpisodeIds } from './newEpisodes'
import { formatClock, formatDateTime } from './format'
import { ChevronRightIcon, CloseIcon, PlayIcon, RefreshIcon, SearchIcon, SettingsIcon, StarIcon } from './Icons'
import { Artwork, BackButton, PodcastHeading } from './ScreenHeader'
import { useEpisodeStates } from './listening'
import { useFeedSearch } from './feedSearch'
import { DirectionalView, ViewTabs } from './MotionViews'
import { MoreActions } from './MoreActions'
import { SequenceConfirmation } from './SequenceConfirmation'
import { OlderEpisodes } from './OlderEpisodes'
import { ShowDescription } from './ShowDescription'
import type { Category, DataApi, Episode, FeedError, Podcast } from './services'
import { useList } from './lists'
import { usePreparedReleases } from './preparedEpisodes'

/** What a podcast's screen lists: all its episodes, or those recently added (see `recentlyAdded`). */
export type PodcastView = 'episodes' | 'recentlyAdded'

const views: { view: PodcastView; label: string }[] = [
  { view: 'episodes', label: 'Episodes' },
  { view: 'recentlyAdded', label: 'Recently Added' },
]

const PODCAST_VIEW_ORDER = views.map(({ view }) => view)

export function PodcastScreen({
  data,
  podcastId,
  podcast,
  categories,
  view,
  onSelectView,
  searchTerm,
  onSearchTermChange,
  backLabel = 'Library',
  onBack,
  onSettings,
  onUnsubscribe,
  sequence,
  onContinue,
  onClear,
  sequenceActive,
  actions,
}: {
  data: DataApi
  podcastId: string
  /** Undefined until the library has loaded it. */
  podcast: Podcast | undefined
  /** The listener's categories; undefined until loaded. */
  categories: Category[] | undefined
  /** Kept by the app, as the search is, so it outlasts a visit to an episode. */
  view: PodcastView
  onSelectView: (view: PodcastView) => void
  /** What the listener is searching its episodes for; empty for nothing. Kept by the app, so it outlasts a visit to an episode. */
  searchTerm: string
  onSearchTermChange: (term: string) => void
  /** Where going back leads, as the back button shows it. */
  backLabel?: 'Library' | 'Search'
  onBack: () => void
  onSettings: () => void
  /** Removes the podcast from the library. Rejects if that failed. */
  onUnsubscribe: () => Promise<void>
  sequence?: { episode: Pick<Episode, 'title' | 'durationSeconds'>; position: number; newRelease?: boolean; retry?: () => void }
  onContinue: () => void
  onClear: () => void
  sequenceActive: boolean
  actions: EpisodeActions
}) {
  const observe = useMemo(() => data.observeEpisodes.bind(data, podcastId), [data, podcastId])
  const episodes = useList(data, observe)
  usePreparedReleases(episodes.status === 'loaded' ? episodes.items : null, actions.prepared)
  const [clearing, setClearing] = useState(false)
  const [unplayedOnly, setUnplayedOnly] = useState(false)
  // Episodes added from the feed while this screen is open, listed at once rather than when the library next says so.
  const [kept, setKept] = useState<Episode[]>([])
  const statesStatus = useEpisodeStates(actions.listening, podcastId)
  const category = categories && (categories.find(({ id }) => id === podcast?.categoryId)?.name ?? OTHER)

  return (
    <main className="podcast subscribed-show">
      <BackButton label={backLabel} destination={backLabel === 'Library' ? 'library' : backLabel} onBack={onBack}>
        {podcast && <FavoriteToggle podcast={podcast} data={data} />}
        <button type="button" className="icon-button" aria-label="Settings" onClick={onSettings}>
          <SettingsIcon size={22} />
        </button>
      </BackButton>
      {podcast ? (
        <header>
          <PodcastHeading artworkUrl={podcast.artworkUrl} title={podcast.title} author={podcast.author} category={category}>
            <ShowDetails>
              <div className="cover-heading">
                <Artwork url={podcast.artworkUrl} />
                <div>
                  <strong>{podcast.title}</strong>
                  {podcast.author && <p className="podcast-author">{podcast.author}</p>}
                </div>
              </div>
              <ShowDescription description={podcast.description} initiallyExpanded />
              {categories && <CategoryPicker podcast={podcast} categories={categories} data={data} />}
              <FeedHealth podcast={podcast} refresh={(id) => data.refreshPodcast(id)} />
              <Unsubscribe podcastTitle={podcast.title} onUnsubscribe={onUnsubscribe} />
            </ShowDetails>
          </PodcastHeading>
        </header>
      ) : (
        <Loading />
      )}
      {podcast && sequence && (
        <section className="sequence-resume">
          <button type="button" onClick={sequence.retry ?? onContinue}>
            <span className="sequence-play"><PlayIcon size={21} /></span>
            <span>
              <strong>Continue listening</strong>{' '}
              <small>{sequence.episode.title}</small>{' '}
              <span className="sequence-time">
                {sequence.newRelease && 'New episode · '}{formatClock(sequence.position)}{sequence.episode.durationSeconds ? ` of ${formatClock(sequence.episode.durationSeconds)}` : ''}
              </span>
            </span>
          </button>
          <MoreActions label="Sequence options">
            <button type="button" className="clear-sequence" onClick={() => setClearing(true)}>
              Clear sequential playback
            </button>
          </MoreActions>
          {sequence.retry && (
            <div className="sequence-retry" role="alert">
              Couldn’t load the episodes in order. Your place is saved.
              <button type="button" onClick={sequence.retry}>Retry</button>
            </div>
          )}
          {clearing && (
            <SequenceConfirmation
              clear
              title="Clear sequential playback?"
              detail={`This removes your saved place in ${podcast.title}. ` + (sequenceActive
                ? 'The current episode will finish, then playback will stop.'
                : 'Your listening history and queue will stay the same.')}
              onCancel={() => setClearing(false)}
              onConfirm={() => {
                setClearing(false)
                onClear()
              }}
            />
          )}
        </section>
      )}
      {/* Wait for the listening state too, so an episode tapped at once still resumes. */}
      {(episodes.status === 'loading' || statesStatus === 'loading') && podcast && <Loading>Loading episodes…</Loading>}
      {episodes.status === 'failed' && <p role="alert">Couldn’t load the episodes.</p>}
      {statesStatus === 'failed' && <p role="alert">Couldn’t load what you’ve played.</p>}
      {episodes.status === 'loaded' &&
        statesStatus !== 'loading' &&
        (episodes.items.length === 0 ? (
          podcast && <p>No episodes yet.</p>
        ) : (
          <EpisodeList
            data={data}
            podcastId={podcastId}
            episodes={episodes.items}
            kept={kept}
            onKept={(episode) => {
              setKept((already) => [...already, episode])
              actions.setAdded(episode, true)
            }}
            view={view}
            onSelectView={onSelectView}
            unplayedOnly={unplayedOnly}
            onUnplayedOnlyChange={setUnplayedOnly}
            searchTerm={searchTerm}
            onSearchTermChange={onSearchTermChange}
            actions={actions}
          />
        ))}
    </main>
  )
}

// Keep the controls mounted while closed so an in-flight refresh or category change retains its state.
function ShowDetails({ children }: { children: ReactNode }) {
  const sheet = useRef<HTMLDialogElement>(null)
  const title = useId()
  return (
    <>
      <button type="button" className="show-details-button" aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}>
        Show details <ChevronRightIcon size={16} />
      </button>
      <dialog
        ref={sheet}
        className="show-details"
        aria-labelledby={title}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <div className="show-details-body">
          <div className="show-details-title">
            <h2 id={title}>Show details</h2>
            <button type="button" className="icon-button" aria-label="Close show details" onClick={() => sheet.current?.close()}>
              <CloseIcon />
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  )
}

/**
 * A podcast's episodes, under two tabs. Episodes has them all, newest first,
 * with a search of them: typing filters the list at once to the titles with
 * every word (`matchWords.ts`), and submitting the search looks through the
 * podcast's whole feed as well, for episodes older than the library keeps
 * (see `OlderEpisodes`). Recently Added has those the listener added or
 * downloaded, and the new one. Each episode has an Add button, which puts
 * it there.
 */
function EpisodeList({
  data,
  podcastId,
  episodes,
  kept,
  onKept,
  view,
  onSelectView,
  unplayedOnly,
  onUnplayedOnlyChange,
  searchTerm,
  onSearchTermChange,
  actions,
}: {
  data: Pick<DataApi, 'searchEpisodes' | 'keepEpisode'>
  podcastId: string
  /** The podcast's episodes as the library has them. */
  episodes: Episode[]
  /** Episodes added from the feed since the screen opened, which the library may not have delivered yet. */
  kept: Episode[]
  onKept: (episode: Episode) => void
  view: PodcastView
  onSelectView: (view: PodcastView) => void
  unplayedOnly: boolean
  onUnplayedOnlyChange: (unplayedOnly: boolean) => void
  searchTerm: string
  onSearchTermChange: (term: string) => void
  actions: EpisodeActions
}) {
  useDownloadUpdates(actions.downloads)
  const stateOf = actions.listening.get
  const formId = useId()
  const term = searchTerm.trim()
  const matches = useMemo(() => wordMatcher(term), [term])
  const feed = useFeedSearch(data, podcastId)
  // A search of the feed belongs to the words it was for: change them, and it no longer shows.
  const load = feed.shown?.term === term ? feed.shown.load : null
  const found = load?.status === 'done' && load.search.outcome === 'found' ? load.search.episodes : null

  const recent = view === 'recentlyAdded'
  const { inLibrary, all } = useMemo(() => {
    const inLibrary = new Map<string, Episode>()
    for (const episode of [...kept, ...episodes]) if (episode.podcastId === podcastId) inLibrary.set(episode.id, episode)
    return { inLibrary, all: newestFirst([...inLibrary.values()]) }
  }, [kept, episodes, podcastId])

  // A download or a play-state change doesn't affect title matches or publication order.
  // `all` is already sorted newest-first, so filtering preserves exact order without re-sorting on every keystroke.
  const titled = useMemo(() => {
    if (recent) return []
    // Keep newly saved feed results under the list until the search changes.
    const keptIds = new Set(kept.map(({ id }) => id))
    const below = new Set(found?.filter(({ id }) => keptIds.has(id)).map(({ id }) => id))
    if (!matches && below.size === 0) return all
    return all.filter(({ title, id }) => (!matches || matches(title)) && !below.has(id))
  }, [recent, all, matches, found, kept])

  const fresh = useNewEpisodeIds(all, actions)
  const wanted = (episode: Episode) => !unplayedOnly || !stateOf(episode.id)?.played
  const rows = recent ? recentlyAdded(all, stateOf, (id) => isStored(actions.downloads.get(id)), fresh) : titled
  const shown = unplayedOnly ? rows.filter(wanted) : rows
  let more: Episode[] | null = null
  if (!recent && found) {
    const titledIds = new Set(titled.map(({ id }) => id))
    more = found.filter((episode) => !titledIds.has(episode.id) && wanted(episode))
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (matches && load?.status !== 'loading') void feed.search(term)
  }

  return (
    <div className="show-episodes">
      <div className="episodes-heading">
        <ViewTabs label="Episodes shown" views={views} value={view} onSelect={onSelectView} />
        <div className="episode-tools">
          {view === 'episodes' && (
            <form id={formId} className="episode-search" role="search" onSubmit={handleSubmit}>
              <SearchIcon size={19} />
              <input
                type="search"
                aria-label="Search episodes"
                placeholder="Search"
                autoComplete="off"
                enterKeyHint="search"
                value={searchTerm}
                onChange={(e) => onSearchTermChange(e.target.value)}
              />
            </form>
          )}
          <label className="episode-filter">
            Unplayed
            <input
              type="checkbox"
              aria-label="Unplayed only"
              className="switch"
              checked={unplayedOnly}
              onChange={(e) => onUnplayedOnlyChange(e.target.checked)}
            />
          </label>
        </div>
      </div>
      <DirectionalView value={view} order={PODCAST_VIEW_ORDER} className="episodes-view">
        {shown.length ? (
          <ol className="episodes" aria-label={recent ? 'Recently added' : 'Episodes'}>
            {shown.map((episode) => (
              <EpisodeRow key={episode.id} episode={episode} isNew={fresh.has(episode.id)} actions={actions} canAdd />
            ))}
          </ol>
        ) : recent ? (
          <p className="recently-added-empty">
            {unplayedOnly
              ? 'No unplayed episodes recently added.'
              : 'Nothing recently added. Episodes you add or download show here, as do new ones.'}
          </p>
        ) : (
          <p>
            {!matches
              ? 'No unplayed episodes.'
              : unplayedOnly
                ? `No unplayed episode titles match “${term}”.`
                : `No episode titles match “${term}”.`}
          </p>
        )}
        {!recent && matches && (
          <OlderEpisodes
            data={data}
            term={term}
            formId={formId}
            load={load}
            more={more}
            inLibrary={(id) => inLibrary.get(id)}
            isNew={(id) => fresh.has(id)}
            onKept={onKept}
            actions={actions}
          />
        )}
      </DirectionalView>
    </div>
  )
}

/**
 * A star that makes the podcast a favorite, shown in Favorites at the
 * library's top as well as in its category, or no longer one. It shows the
 * choice while it is saved. A new favorite goes last: its place is the time
 * it was starred.
 */
function FavoriteToggle({ podcast, data }: { podcast: Podcast; data: Pick<DataApi, 'placeFavorite'> }) {
  const favorite = podcast.favoriteOrder !== null
  // The choice being saved, shown until the library brings the podcast changed from how it was when chosen.
  const [saving, setSaving] = useState<{ favorite: boolean; from: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  const shown = saving !== null && saving.from === favorite ? saving.favorite : favorite

  async function toggle() {
    setSaving({ favorite: !shown, from: favorite })
    setFailed(false)
    try {
      await data.placeFavorite(podcast.id, shown ? null : Date.now())
    } catch {
      setSaving(null)
      setFailed(true)
    }
  }

  return (
    <div className="favorite-toggle">
      <button
        type="button"
        className={shown ? 'icon-button starred' : 'icon-button'}
        aria-pressed={shown}
        aria-label="Favorite"
        onClick={() => void toggle()}
      >
        <StarIcon size={24} filled={shown} />
      </button>
      {failed && <p role="alert">Couldn’t change your favorites. Check your connection and try again.</p>}
    </div>
  )
}

/** How long to show a requested refresh as under way when nothing comes of it, as for a feed found unchanged. */
const REFRESH_CHECK_MS = 30_000

const feedErrorMessages: Record<FeedError, string> = {
  unreachable: 'The last refresh failed: couldn’t reach the feed.',
  notAFeed: 'The last refresh failed: the URL no longer gives a podcast feed.',
  invalidUrl: 'The last refresh failed: the feed URL isn’t valid.',
  failed: 'The last refresh failed. It will be tried again within the hour.',
}

/**
 * When the feed last refreshed and whether the latest attempt failed, kept
 * current as refreshes record results, and a button to refresh it now.
 */
function FeedHealth({ podcast, refresh }: { podcast: Podcast; refresh: (podcastId: string) => Promise<void> }) {
  const { id, lastFetchedAt, lastFetchError } = podcast
  const [request, setRequest] = useState<
    | { status: 'idle' | 'sending' | 'failed' }
    /** Asked, and waiting for a result other than the one recorded when asked. */
    | { status: 'checking'; lastFetchedAt: string | null; lastFetchError: FeedError | null }
  >({ status: 'idle' })
  const checking =
    request.status === 'checking' &&
    request.lastFetchedAt === lastFetchedAt &&
    request.lastFetchError === lastFetchError

  // A feed found unchanged records nothing, so stop waiting after a while.
  useEffect(() => {
    if (!checking) return
    const timer = setTimeout(() => setRequest({ status: 'idle' }), REFRESH_CHECK_MS)
    return () => clearTimeout(timer)
  }, [checking])

  async function handleRefresh() {
    setRequest({ status: 'sending' })
    try {
      await refresh(id)
      setRequest({ status: 'checking', lastFetchedAt, lastFetchError })
    } catch {
      setRequest({ status: 'failed' })
    }
  }

  return (
    <section className="feed-health" aria-label="Feed">
      <p>
        {lastFetchedAt ? (
          <>
            Last refreshed <time dateTime={lastFetchedAt}>{formatDateTime(lastFetchedAt)}</time>
          </>
        ) : (
          'Not refreshed yet'
        )}
        <span className="feed-schedule">Checked hourly</span>
      </p>
      <button
        type="button"
        onClick={() => void handleRefresh()}
        disabled={request.status === 'sending' || checking}
      >
        <RefreshIcon size={18} /> Refresh
      </button>
      {lastFetchError && <p role="alert">{feedErrorMessages[lastFetchError]}</p>}
      {checking && <p role="status">Checking for new episodes…</p>}
      {request.status === 'failed' && <p role="alert">Couldn’t refresh. Check your connection and try again.</p>}
    </section>
  )
}

/** A button to unsubscribe, which asks first, as unsubscribing also forgets the listener's place in every episode. */
function Unsubscribe({ podcastTitle, onUnsubscribe }: { podcastTitle: string; onUnsubscribe: () => Promise<void> }) {
  const [step, setStep] = useState<'idle' | 'sending' | 'failed'>('idle')
  const confirmation = useRef<HTMLDialogElement>(null)

  async function handleConfirm() {
    setStep('sending')
    try {
      // Once done, this screen is gone: the app returns to the library.
      await onUnsubscribe()
    } catch {
      confirmation.current?.close()
      setStep('failed')
    }
  }

  return (
    <section className="unsubscribe">
      <button type="button" onClick={() => confirmation.current?.showModal()}>Unsubscribe</button>
      {step === 'failed' && <p role="alert">Couldn’t unsubscribe. Check your connection and try again.</p>}
      <dialog
        ref={confirmation}
        className="confirm-sheet"
        role="alertdialog"
        aria-labelledby="unsubscribe-title"
        aria-describedby="unsubscribe-detail"
        onCancel={(event) => {
          if (step === 'sending') event.preventDefault()
        }}
      >
        <h2 id="unsubscribe-title">Unsubscribe from {podcastTitle}?</h2>
        <p id="unsubscribe-detail">Its episodes and your place in them will be removed from your library and queue.</p>
        <button type="button" onClick={() => confirmation.current?.close()} disabled={step === 'sending'}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={() => void handleConfirm()} disabled={step === 'sending'}>
          Unsubscribe
        </button>
        {step === 'sending' && <p role="status">Unsubscribing…</p>}
      </dialog>
    </section>
  )
}
