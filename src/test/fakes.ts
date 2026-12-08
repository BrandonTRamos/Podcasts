import {
  type AuthService,
  type DataApi,
  type Device,
  type DeviceStorage,
  type Category,
  type Chapter,
  type Cue,
  type DirectoryGenre,
  type DirectoryPodcast,
  type Episode,
  type EpisodeSearch,
  type EpisodeState,
  type EpisodeStateChange,
  type FeedError,
  type InProgressEpisode,
  type Observer,
  type Podcast,
  type PodcastPreview,
  type PodcastPreviewResult,
  type PodcastSearch,
  type PreviewEpisode,
  type QueuedEpisode,
  type QueueSnapshot,
  type SavedEpisodeState,
  type Services,
  type SignInResult,
  type StoredSession,
  type SubscribeRequestState,
  type SubscribeStart,
  type User,
  LATEST_EPISODES_LIMIT,
  previewEpisodeId,
  previewPodcastId,
} from '../services'
import { isInProgress, newestFirst } from '../episodes'
import { assembleIphoneServices } from '../iphoneAssembly'
import { memoryText, type TextStore } from '../playbackLog'
import { wordMatcher } from '../../amplify/feeds/matchWords'
import { FakeNativeBridge } from './fakeNativeBridge'

export { FakeNativeBridge }

const SESSION_KEY = 'fake-auth-session'

interface FakeSession {
  user: User
  /** Its tokens have expired: renewing them needs the network. */
  expired?: boolean
  /** It can be renewed; false once its refresh token has expired too. */
  renewable?: boolean
}

function readSession(): FakeSession | null {
  const stored = localStorage.getItem(SESSION_KEY)
  return stored ? (JSON.parse(stored) as FakeSession) : null
}

/**
 * In-memory stand-in for Cognito. Like Amplify, it keeps the session in
 * `localStorage`, so rendering a fresh `<App>` behaves like a page reload.
 * A session can be expired (`expireSession`), as it does after an hour;
 * confirming it then renews it, which needs the `device` to be online.
 */
export function fakeAuth(account: { email: string; password: string }, { device }: { device?: Pick<Device, 'isOnline'> } = {}) {
  return {
    async storedSession(): Promise<StoredSession> {
      const session = readSession()
      if (!session) return { status: 'signedOut' }
      if (session.expired) {
        if (device && !device.isOnline()) return { status: 'unconfirmed' }
        if (session.renewable === false) {
          localStorage.removeItem(SESSION_KEY)
          return { status: 'signedOut' }
        }
        localStorage.setItem(SESSION_KEY, JSON.stringify({ user: session.user }))
      }
      return { status: 'signedIn', user: session.user }
    },
    async signIn(email: string, password: string): Promise<SignInResult> {
      if (email !== account.email || password !== account.password) {
        return { ok: false, message: 'Incorrect email or password.' }
      }
      const user = { email }
      localStorage.setItem(SESSION_KEY, JSON.stringify({ user }))
      return { ok: true, user }
    },
    async signOut() {
      localStorage.removeItem(SESSION_KEY)
      return { ok: true }
    },
    /**
     * The stored session's tokens expire, as they do an hour after they were
     * issued. Unless `renewable` is false (its refresh token has expired too),
     * the next check online renews it.
     */
    expireSession({ renewable = true }: { renewable?: boolean } = {}) {
      const session = readSession()
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify({ ...session, expired: true, renewable }))
    },
  } satisfies AuthService & Record<string, unknown>
}

/** A device's connection to the fake backend. */
interface Connection {
  /** Its live updates are not arriving, as when iOS suspends a backgrounded app. */
  asleep: boolean
  /** This device alone has lost its network. */
  offline: boolean
}

/**
 * In-memory stand-in for the data API and the backend behind it. Feeds the
 * fake "internet" knows are added with `publishFeed`; a subscribe to any other
 * URL ends as unreachable. Subscribing returns a pending request, as the real
 * API does; `finishSubscribing` runs the background check, and `ingest`
 * delivers episodes, to whoever is observing.
 *
 * The returned API is one device's view of the backend; `anotherDevice` gives
 * a second view of the same data, as another phone or computer would have. A
 * device that is `asleep` misses live updates, and does not get them later.
 * `goOffline` takes the network away from every device at once, ending every
 * live observation with an error, as a dropped connection does; `goOnline`
 * brings it back, for new observations. A device's `disconnect` and
 * `reconnect` do the same for that device alone.
 *
 * Of two saves to an episode's listening state, the one whose change was made
 * later wins, whichever arrives last.
 *
 * Given somewhere to `keptIn`, it keeps its records there after every change,
 * and starts from those it finds there: the library, its episodes and what is
 * known of them, the categories, and the listening states with when each
 * change was made. So building it again over the same place is the backend as
 * it was left. What is only set up for a test (feeds, the directory, holds and
 * failures) and pending subscribes are not kept.
 */
export function fakeDataApi({ keptIn }: { keptIn?: TextStore } = {}) {
  const podcasts: (Podcast & { feedUrl: string })[] = []
  const episodes: Episode[] = []
  /** Each episode's show notes, by ID, kept apart as the client fetches them apart. */
  const showNotes = new Map<string, string | null>()
  /** Each episode's published chapters, by ID: those its feed's chapters file lists, as the backend reads them. */
  const publishedChapters = new Map<string, Chapter[]>()
  /** Asks for published chapters: failing as when the backend can't fetch the chapters file (unavailable). */
  const publishedChaptersAsks = episodeFileAsks('The chapters file could not be fetched')
  const showNotesAsks = heldAsks()
  const showNotesRequests: string[] = []
  /** Every podcast ID whose episode states were observed, in order. */
  const episodeStateObservations: string[] = []
  /** Each episode's transcript, by ID, as the backend reads it: absent when its feed points to none. */
  const transcripts = new Map<string, Cue[]>()
  /** Asks for transcripts: failing as when the backend can't fetch one (unavailable). */
  const transcriptAsks = episodeFileAsks('The transcript could not be fetched')
  /** Episodes each podcast's feed lists further back than the library keeps, until one is kept. */
  const olderEpisodes: Episode[] = []
  /** The podcasts whose feeds can't be fetched just now. */
  const unreachableFeeds = new Set<string>()
  /** Every search of a feed for episodes, in order. */
  const episodeSearches: { podcastId: string; term: string }[] = []
  /** The episode searches asked for and not yet answered, while they are held. */
  let heldEpisodeSearches: (() => void)[] | null = null
  const states = new Map<string, SavedEpisodeState>()
  /** When the change each state holds was made, by episode. */
  const changeTimes = new Map<string, string>()
  /** Every listening-state change the backend received, in order. */
  const stateWrites: EpisodeStateChange[] = []
  const feeds = new Map<string, Pick<Podcast, 'title' | 'author' | 'artworkUrl' | 'description'> | 'notAFeed' | 'failed'>()
  const requests = new Map<string, { feedUrl: string; state: SubscribeRequestState }>()
  /** The public podcast directory's listings. */
  const directory: (Omit<DirectoryPodcast, 'podcastId'> & { genre: DirectoryGenre | null })[] = []
  let directoryBroken = false
  /** Every search term asked of the directory, in order. */
  const searchRequests: string[] = []
  /** Every chart asked for, in order: a genre, or null for the chart of all podcasts. */
  const chartRequests: (DirectoryGenre | null)[] = []
  /** The charts asked for and not yet answered, while they are held. */
  let heldCharts: (() => void)[] | null = null
  /** Configured preview responses by feed URL: a podcast preview, non-found outcome, or error to reject with. */
  const previews = new Map<string, PodcastPreview | 'invalidUrl' | 'unreachable' | 'notAFeed' | Error>()
  /** Asks for podcast previews: counted per feed URL, and able to be held. */
  const previewAsks = episodeFileAsks('Could not load podcast preview')
  const podcastListeners = new Set<Listener<Podcast[]>>()
  const categories: Category[] = []
  const categoryListeners = new Set<Listener<Category[]>>()
  const episodeListeners = new Map<string, Set<Listener<Episode[]>>>()
  const latestListeners = new Set<Listener<Episode[]>>()
  /** The podcasts asked to be refreshed, in order. */
  const refreshRequests: string[] = []
  const stateListeners = new Map<string, Set<Listener<SavedEpisodeState[]>>>()
  const requestListeners = new Map<string, Set<Listener<SubscribeRequestState>>>()
  const queueListeners = new Set<Listener<QueueSnapshot>>()
  const inProgressListeners = new Set<Listener<InProgressEpisode[]>>()
  let failNext = false
  let offline = false
  /** Saves that have reached the backend but not been applied, while `holdSaves` holds them. */
  let heldSaves: (() => void)[] | null = null
  let nextId = 1
  /** The backend's clock, for each state's updated time: a second on with every write. */
  let tick = 0
  const timeAt = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString()

  /** Writes every record to where they are kept, if anywhere. */
  function keep() {
    keptIn?.write(
      JSON.stringify({
        version: 1,
        podcasts,
        categories,
        episodes,
        olderEpisodes,
        showNotes: [...showNotes],
        publishedChapters: [...publishedChapters],
        transcripts: [...transcripts],
        states: [...states],
        changeTimes: [...changeTimes],
        nextId,
        tick,
      } satisfies KeptRecords),
    )
  }

  const kept = keptIn?.read()
  /** It started from records kept before. */
  const restored = Boolean(kept)
  if (kept) {
    const records = JSON.parse(kept) as KeptRecords
    podcasts.push(...records.podcasts)
    categories.push(...records.categories)
    episodes.push(...records.episodes)
    olderEpisodes.push(...records.olderEpisodes)
    records.showNotes.forEach(([id, notes]) => showNotes.set(id, notes))
    records.publishedChapters.forEach(([id, chapters]) => publishedChapters.set(id, chapters))
    records.transcripts.forEach(([id, cues]) => transcripts.set(id, cues))
    records.states.forEach(([id, state]) => states.set(id, state))
    records.changeTimes.forEach(([id, at]) => changeTimes.set(id, at))
    nextId = records.nextId
    tick = records.tick
  }

  const publicPodcasts = () => podcasts.map(({ feedUrl: _feedUrl, ...podcast }) => podcast)
  const episodesOf = (podcastId: string) => episodes.filter((episode) => episode.podcastId === podcastId)
  /** As the backend's date index gives them: dated only, newest first. */
  const latestEpisodes = () =>
    episodes
      .filter((episode) => episode.publishedAt !== null)
      .sort((a, b) => Date.parse(b.publishedAt!) - Date.parse(a.publishedAt!))
      .slice(0, LATEST_EPISODES_LIMIT)
  const statesOf = (podcastId: string) => [...states.values()].filter((state) => state.podcastId === podcastId)
  const queue = (): QueuedEpisode[] =>
    [...states.values()]
      .filter((state) => state.queueOrder !== null)
      .map((state) => ({ state, episode: episodes.find((episode) => episode.id === state.episodeId)! }))
  const inProgress = (): InProgressEpisode[] =>
    [...states.values()]
      .filter(isInProgress)
      .map((state) => ({ state, episode: episodes.find((episode) => episode.id === state.episodeId)! }))

  function listenersFor<T>(map: Map<string, Set<Listener<T>>>, key: string) {
    const listeners = map.get(key) ?? new Set()
    map.set(key, listeners)
    return listeners
  }

  function listen<T>(connection: Connection, listeners: Set<Listener<T>>, observer: Observer<T>, current: () => T) {
    const listener = { connection, observer }
    listeners.add(listener)
    queueMicrotask(() => {
      if (!listeners.has(listener)) return
      if (!offline && !connection.offline) return observer.next(current())
      listeners.delete(listener)
      observer.error()
    })
    return () => void listeners.delete(listener)
  }

  const everyListenerSet = (): Set<Listener<never>>[] =>
    [
      podcastListeners,
      categoryListeners,
      latestListeners,
      queueListeners,
      inProgressListeners,
      ...episodeListeners.values(),
      ...stateListeners.values(),
      ...requestListeners.values(),
    ] as Set<Listener<never>>[]

  function notify<T>(listeners: Set<Listener<T>> | undefined, value: T) {
    listeners?.forEach(({ connection, observer }) => connection.asleep || connection.offline || offline || observer.next(value))
  }

  /** The directory's listings that pass, in the order listed, each marked if it is in the library. */
  function listed(pass: (listing: (typeof directory)[number]) => boolean): DirectoryPodcast[] {
    return directory.filter(pass).map(({ genre: _genre, ...listing }) => ({
      ...listing,
      podcastId: podcasts.find((podcast) => podcast.feedUrl === listing.feedUrl)?.id ?? null,
    }))
  }

  /** Fails the request if the network is down. */
  function reach(connection: Connection) {
    if (offline || connection.offline) throw new Error('Network error')
    if (failNext) {
      failNext = false
      throw new Error('Network error')
    }
  }

  const notifyPodcasts = () => notify(podcastListeners, publicPodcasts())
  const notifyCategories = () => notify(categoryListeners, categories.map((category) => ({ ...category })))

  function addPodcast(feedUrl: string, feed: Omit<Podcast, 'id'>) {
    const podcast = { id: `podcast-${nextId++}`, feedUrl, ...feed }
    podcasts.push(podcast)
    keep()
    notifyPodcasts()
    return podcast.id
  }

  function settle(requestId: string, state: SubscribeRequestState) {
    requests.get(requestId)!.state = state
    notify(requestListeners.get(requestId), state)
  }

  function storeState(
    episodeId: string,
    podcastId: string,
    change: EpisodeStateChange,
    changedAt?: string,
  ): SavedEpisodeState {
    const saved = {
      episodeId,
      podcastId,
      positionSeconds: 0,
      played: false,
      queueOrder: null,
      addedAt: null,
      ...states.get(episodeId),
      ...change,
      updatedAt: timeAt(++tick),
    }
    states.set(episodeId, saved)
    changeTimes.set(episodeId, changedAt ?? saved.updatedAt)
    keep()
    return saved
  }

  function view(connection: Connection): DataApi {
    return {
      observePodcasts(observer) {
        return listen(connection, podcastListeners, observer, publicPodcasts)
      },
      observeCategories(observer) {
        return listen(connection, categoryListeners, observer, () => categories.map((category) => ({ ...category })))
      },
      async createCategory(name) {
        reach(connection)
        const category = { id: `category-${nextId++}`, name }
        categories.push(category)
        keep()
        queueMicrotask(notifyCategories)
        return { ...category }
      },
      async renameCategory(categoryId, name) {
        reach(connection)
        const category = categories.find((c) => c.id === categoryId)
        if (!category) throw new Error('No such category')
        category.name = name
        keep()
        queueMicrotask(notifyCategories)
      },
      async deleteCategory(categoryId) {
        reach(connection)
        removeWhere(categories, (category) => category.id === categoryId)
        keep()
        queueMicrotask(notifyCategories)
      },
      async setPodcastCategory(podcastId, categoryId) {
        reach(connection)
        const podcast = podcasts.find((p) => p.id === podcastId)
        if (!podcast) throw new Error('No such podcast')
        podcast.categoryId = categoryId
        podcast.libraryOrder = null
        keep()
        queueMicrotask(notifyPodcasts)
      },
      async placePodcast(podcastId, categoryId, libraryOrder) {
        reach(connection)
        const podcast = podcasts.find((p) => p.id === podcastId)
        if (!podcast) throw new Error('No such podcast')
        podcast.categoryId = categoryId
        podcast.libraryOrder = libraryOrder
        keep()
        queueMicrotask(notifyPodcasts)
      },
      async placeFavorite(podcastId, favoriteOrder) {
        reach(connection)
        const podcast = podcasts.find((p) => p.id === podcastId)
        if (!podcast) throw new Error('No such podcast')
        podcast.favoriteOrder = favoriteOrder
        keep()
        queueMicrotask(notifyPodcasts)
      },
      observeEpisodes(podcastId, observer) {
        return listen(connection, listenersFor(episodeListeners, podcastId), observer, () => episodesOf(podcastId))
      },
      observeLatestEpisodes(observer) {
        return listen(connection, latestListeners, observer, latestEpisodes)
      },
      async getShowNotes(episodeId) {
        reach(connection)
        showNotesRequests.push(episodeId)
        await showNotesAsks.answered()
        return showNotes.get(episodeId) ?? null
      },
      async getPublishedChapters(episodeId) {
        reach(connection)
        await publishedChaptersAsks.ask(episodeId)
        return (publishedChapters.get(episodeId) ?? []).map((chapter) => ({ ...chapter }))
      },
      async getTranscript(episodeId) {
        reach(connection)
        await transcriptAsks.ask(episodeId)
        return (transcripts.get(episodeId) ?? []).map((cue) => ({ ...cue }))
      },
      async refreshPodcast(podcastId) {
        reach(connection)
        refreshRequests.push(podcastId)
      },
      async searchEpisodes(podcastId, term): Promise<EpisodeSearch> {
        reach(connection)
        episodeSearches.push({ podcastId, term })
        if (heldEpisodeSearches) await new Promise<void>((release) => heldEpisodeSearches!.push(release))
        if (unreachableFeeds.has(podcastId)) return { outcome: 'feedUnavailable' }
        const matches = wordMatcher(term)
        const inFeed = [...episodesOf(podcastId), ...olderEpisodes.filter((episode) => episode.podcastId === podcastId)]
        const found = newestFirst(inFeed).filter(
          (episode) => matches?.(`${episode.title}\n${showNotes.get(episode.id) ?? ''}`) ?? false,
        )
        return { outcome: 'found', episodes: found.slice(0, 50).map((episode) => ({ ...episode })), more: found.length > 50 }
      },
      async keepEpisode(podcastId, episodeId) {
        reach(connection)
        if (unreachableFeeds.has(podcastId)) return 'feedUnavailable'
        if (episodes.some((episode) => episode.id === episodeId)) return 'kept'
        const index = olderEpisodes.findIndex((episode) => episode.id === episodeId && episode.podcastId === podcastId)
        if (index === -1) return 'notFound'
        episodes.push(...olderEpisodes.splice(index, 1))
        keep()
        // The new episode reaches observers a little after the call answers, as a live update does.
        queueMicrotask(() => {
          notify(episodeListeners.get(podcastId), episodesOf(podcastId))
          notify(latestListeners, latestEpisodes())
        })
        return 'kept'
      },
      async searchPodcasts(term): Promise<PodcastSearch> {
        reach(connection)
        searchRequests.push(term)
        if (directoryBroken) return { outcome: 'directoryUnavailable' }
        const wanted = term.trim().toLowerCase()
        return { outcome: 'found', podcasts: listed((listing) => wanted !== '' && listing.title.toLowerCase().includes(wanted)) }
      },
      async topPodcasts(genre): Promise<PodcastSearch> {
        reach(connection)
        chartRequests.push(genre)
        if (heldCharts) await new Promise<void>((release) => heldCharts!.push(release))
        if (directoryBroken) return { outcome: 'directoryUnavailable' }
        return { outcome: 'found', podcasts: listed((listing) => genre === null || listing.genre === genre) }
      },
      async previewPodcast(feedUrl): Promise<PodcastPreviewResult> {
        await previewAsks.ask(feedUrl)
        reach(connection)
        const configured = previews.get(feedUrl)
        if (configured instanceof Error) throw configured
        if (typeof configured === 'string') return { outcome: configured }
        if (configured) {
          return {
            outcome: 'found',
            podcast: {
              ...configured,
              // Mirrors the backend `previewPodcast` cap of 25 episodes.
              episodes: configured.episodes.slice(0, 25).map((episode) => ({ ...episode })),
            },
          }
        }
        if (!/^https?:\/\//.test(feedUrl)) return { outcome: 'invalidUrl' }
        const feed = feeds.get(feedUrl)
        if (feed === undefined || feed === 'failed') return { outcome: 'unreachable' }
        if (feed === 'notAFeed') return { outcome: 'notAFeed' }
        return {
          outcome: 'found',
          podcast: {
            title: feed.title,
            author: feed.author,
            artworkUrl: feed.artworkUrl,
            description: feed.description,
            episodes: [],
          },
        }
      },
      async subscribeToFeed(feedUrl): Promise<SubscribeStart> {
        reach(connection)
        if (!/^https?:\/\//.test(feedUrl)) return { outcome: 'invalidUrl' }
        const existing = podcasts.find((podcast) => podcast.feedUrl === feedUrl)
        if (existing) return { outcome: 'alreadySubscribed', podcastId: existing.id }
        const requestId = `request-${nextId++}`
        requests.set(requestId, { feedUrl, state: { status: 'pending' } })
        return { outcome: 'pending', requestId }
      },
      async unsubscribe(podcastId) {
        reach(connection)
        removeWhere(podcasts, (podcast) => podcast.id === podcastId)
        removeWhere(episodes, (episode) => episode.podcastId === podcastId)
        for (const state of statesOf(podcastId)) states.delete(state.episodeId)
        const queueAsOf = timeAt(++tick)
        keep()
        notifyPodcasts()
        notify(episodeListeners.get(podcastId), [])
        notify(latestListeners, latestEpisodes())
        notify(stateListeners.get(podcastId), [])
        notify(queueListeners, { entries: queue(), asOf: queueAsOf })
        notify(inProgressListeners, inProgress())
      },
      observeSubscribeRequest(requestId, observer) {
        return listen(connection, listenersFor(requestListeners, requestId), observer, () => requests.get(requestId)!.state)
      },
      observeEpisodeStates(podcastId, observer) {
        episodeStateObservations.push(podcastId)
        return listen(connection, listenersFor(stateListeners, podcastId), observer, () => statesOf(podcastId))
      },
      async saveEpisodeState(episodeId, podcastId, change, changedAt) {
        reach(connection)
        if (heldSaves) await new Promise<void>((resolve) => heldSaves!.push(resolve))
        stateWrites.push({ ...change })
        const held = states.get(episodeId)
        const heldChangedAt = changeTimes.get(episodeId)
        // A change made later is already saved: it wins.
        if (held && heldChangedAt && Date.parse(heldChangedAt) > Date.parse(changedAt)) return held
        const saved = storeState(episodeId, podcastId, change, changedAt)
        // The write's own subscription event arrives separately from its response, as with the real API.
        queueMicrotask(() => {
          notify(stateListeners.get(podcastId), statesOf(podcastId))
          notify(queueListeners, { entries: queue(), asOf: saved.updatedAt })
          notify(inProgressListeners, inProgress())
        })
        return saved
      },
      observeQueue(observer) {
        return listen(connection, queueListeners, observer, () => ({ entries: queue(), asOf: null }))
      },
      observeInProgress(observer) {
        return listen(connection, inProgressListeners, observer, inProgress)
      },
    }
  }

  /** Ends the live observations of every device, or of the one given, with an error. */
  function dropObservers(connection?: Connection) {
    for (const listeners of everyListenerSet()) {
      for (const listener of [...listeners]) {
        if (connection && listener.connection !== connection) continue
        listeners.delete(listener)
        listener.observer.error()
      }
    }
  }

  function device() {
    const connection: Connection = { asleep: false, offline: false }
    return Object.assign(view(connection), {
      /** Live updates stop arriving, as when iOS suspends the app in the background. */
      sleep() {
        connection.asleep = true
      },
      /** Live updates arrive again. Those missed while asleep are not replayed. */
      wake() {
        connection.asleep = false
      },
      /** This device alone loses its network: its requests fail, and its live observations end with an error. */
      disconnect() {
        connection.offline = true
        dropObservers(connection)
      },
      /** This device's network comes back, for new requests and observations. */
      reconnect() {
        connection.offline = false
      },
    })
  }

  return Object.assign(device(), {
    /** It started from records kept before, and not from nothing. */
    restored,
    /** A second device (another phone or computer) on the same account. */
    anotherDevice: device,
    /** Makes a feed reachable. */
    publishFeed(feedUrl: string, podcast: Pick<Podcast, 'title'> & Partial<Pick<Podcast, 'author' | 'artworkUrl' | 'description'>>) {
      feeds.set(feedUrl, { author: null, artworkUrl: null, description: null, ...podcast })
    },
    /** Configures a podcast preview response for `feedUrl` with deterministic synthetic preview IDs. Returns its episodes. */
    publishPreview(
      feedUrl: string,
      preview: {
        title: string
        author?: string | null
        artworkUrl?: string | null
        description?: string | null
        episodes?: (Omit<PreviewEpisode, 'id' | 'podcastId' | 'guid' | 'enclosureUrl' | 'showNotes'> &
          Partial<Pick<PreviewEpisode, 'guid' | 'enclosureUrl' | 'showNotes'>>)[]
      },
    ): PreviewEpisode[] {
      const podcastId = previewPodcastId(feedUrl)
      const builtEpisodes: PreviewEpisode[] = (preview.episodes ?? []).map((episode, index) => {
        const guid = episode.guid ?? `preview-ep-${index + 1}`
        return {
          id: previewEpisodeId(feedUrl, guid),
          podcastId,
          guid,
          title: episode.title,
          publishedAt: episode.publishedAt,
          durationSeconds: episode.durationSeconds,
          enclosureUrl: episode.enclosureUrl ?? `https://media.example.com/preview-${nextId++}.mp3`,
          showNotes: episode.showNotes ?? null,
        }
      })
      previews.set(feedUrl, {
        title: preview.title,
        author: preview.author ?? null,
        artworkUrl: preview.artworkUrl ?? null,
        description: preview.description ?? null,
        episodes: builtEpisodes,
      })
      return builtEpisodes.map((episode) => ({ ...episode }))
    },
    /** Configures a non-found outcome or thrown error for `previewPodcast(feedUrl)`. */
    setPreviewOutcome(feedUrl: string, outcome: 'invalidUrl' | 'unreachable' | 'notAFeed' | Error) {
      previews.set(feedUrl, outcome)
    },
    holdPreviews: previewAsks.hold,
    releasePreviews: previewAsks.release,
    /** How many times `previewPodcast` has been asked for this feed URL. */
    previewAskedFor: previewAsks.askedFor,
    /**
     * Lists a show in the public directory, which a search for part of its
     * title finds. The chart of all podcasts lists it too, after those listed
     * before it, and so does the chart of its `genre`, if it has one. Its feed
     * is published too, unless it is to be `unreachable`.
     */
    listInDirectory(
      listing: Omit<DirectoryPodcast, 'podcastId'>,
      { feed = 'published', genre = null }: { feed?: 'published' | 'unreachable'; genre?: DirectoryGenre | null } = {},
    ) {
      directory.push({ ...listing, genre })
      if (feed === 'published') {
        const { title, author, artworkUrl } = listing
        feeds.set(listing.feedUrl, { title, author, artworkUrl, description: null })
      }
    },
    /** Every search term asked of the directory, in order. */
    searchRequests,
    /** Every chart asked for, in order: a genre, or null for the chart of all podcasts. */
    chartRequests,
    /** How many times `getShowNotes` has been asked for this episode ID. */
    showNotesAskedFor(episodeId: string) {
      return showNotesRequests.filter((id) => id === episodeId).length
    },
    /** How many times `observeEpisodeStates` has been asked for this podcast ID. */
    episodeStatesObservedFor(podcastId: string) {
      return episodeStateObservations.filter((id) => id === podcastId).length
    },
    /** Charts stop being answered, as if slow on the way, until `releaseCharts`. */
    holdCharts() {
      heldCharts = []
    },
    /** Answers the charts held, the one asked for last first when `newestFirst`, as a network can reorder them; later ones are answered at once. */
    releaseCharts({ newestFirst = false }: { newestFirst?: boolean } = {}) {
      const held = heldCharts ?? []
      heldCharts = null
      for (const release of newestFirst ? held.reverse() : held) release()
    },
    /** The directory stops answering searches and charts usefully, as when it is down or rate-limiting. */
    breakDirectory() {
      directoryBroken = true
    },
    repairDirectory() {
      directoryBroken = false
    },
    /** Makes a URL reachable but not a podcast feed (a web page, say). */
    publishWebPage(url: string) {
      feeds.set(url, 'notAFeed')
    },
    /** The background check for this URL fails unexpectedly. */
    breakBackgroundFor(url: string) {
      feeds.set(url, 'failed')
    },
    /** The next request fails as if the network were down. */
    failNextRequest() {
      failNext = true
    },
    /** Saves stop being applied, as if slow on the way, until `releaseSaves`. */
    holdSaves() {
      heldSaves = []
    },
    /** Applies the saves held, newest arrival first when `newestFirst`, as a network can reorder them; later ones go straight through. */
    releaseSaves({ newestFirst = false }: { newestFirst?: boolean } = {}) {
      const held = heldSaves ?? []
      heldSaves = null
      ;(newestFirst ? [...held].reverse() : held).forEach((apply) => apply())
    },
    /** The network goes down for every device: requests fail, and live observations end with an error. */
    goOffline() {
      offline = true
      dropObservers()
    },
    /** The network comes back: requests and new observations work again. */
    goOnline() {
      offline = false
    },
    /** Runs the background check of every pending subscribe, as the backend does. */
    finishSubscribing() {
      for (const [requestId, { feedUrl, state }] of requests) {
        if (state.status !== 'pending') continue
        const feed = feeds.get(feedUrl)
        if (feed === undefined) settle(requestId, { status: 'unreachable' })
        else if (typeof feed === 'string') settle(requestId, { status: feed })
        else {
          const podcastId = addPodcast(feedUrl, { ...feed, lastFetchedAt: timeAt(tick), lastFetchError: null, categoryId: null, libraryOrder: null, favoriteOrder: null })
          settle(requestId, { status: 'subscribed', podcastId })
        }
      }
    },
    /** A podcast already in the library. Returns its ID. */
    seedPodcast(feedUrl: string, podcast: Pick<Podcast, 'title'> & Partial<Omit<Podcast, 'id' | 'title'>>) {
      return addPodcast(feedUrl, {
        author: null,
        artworkUrl: null,
        description: null,
        lastFetchedAt: null,
        lastFetchError: null,
        categoryId: null,
        libraryOrder: null,
        favoriteOrder: null,
        ...podcast,
      })
    },
    /** A category the listener already made. Returns its ID. */
    seedCategory(name: string) {
      const id = `category-${nextId++}`
      categories.push({ id, name })
      keep()
      notifyCategories()
      return id
    },
    /** A refresh of the podcast's feed records its outcome, as the backend does after an hourly or requested refresh. */
    recordRefresh(podcastId: string, outcome: { lastFetchedAt?: string; lastFetchError: FeedError | null }) {
      Object.assign(podcasts.find((podcast) => podcast.id === podcastId)!, outcome)
      keep()
      notifyPodcasts()
    },
    /** The podcasts asked to be refreshed on demand, oldest first. */
    refreshRequests(): readonly string[] {
      return refreshRequests
    },
    podcastIdFor(feedUrl: string) {
      return podcasts.find((podcast) => podcast.feedUrl === feedUrl)?.id
    },
    /**
     * Delivers ingested episodes, as the background step does after adding the
     * podcast, or a refresh does on finding new ones. An episode given no
     * enclosure URL gets one of its own, and one given no show notes,
     * published chapters or transcript has none. One given a transcript, even
     * an empty one, has one as far as its feed says. Returns their IDs.
     */
    ingest(
      podcastId: string,
      newEpisodes: (Omit<Episode, 'podcastId' | 'id' | 'enclosureUrl'> &
        Partial<Pick<Episode, 'enclosureUrl'>> & { showNotes?: string | null; publishedChapters?: Chapter[]; transcript?: Cue[] })[],
    ) {
      const ids = newEpisodes.map(({ showNotes: notes = null, publishedChapters: chapters = [], transcript, ...episode }) => {
        const id = `episode-${nextId++}`
        episodes.push({
          id,
          podcastId,
          enclosureUrl: `https://media.example.com/${id}.mp3`,
          ...episode,
          ...(transcript ? { hasTranscript: true } : {}),
        })
        showNotes.set(id, notes)
        publishedChapters.set(id, chapters)
        if (transcript) transcripts.set(id, transcript)
        return id
      })
      keep()
      notify(episodeListeners.get(podcastId), episodesOf(podcastId))
      notify(latestListeners, latestEpisodes())
      return ids
    },
    /**
     * Lists episodes in the podcast's feed that are further back than the
     * library keeps: found only by searching the feed, and in the library
     * once kept. Returns their IDs.
     */
    publishOlderEpisodes(
      podcastId: string,
      older: (Omit<Episode, 'podcastId' | 'id' | 'enclosureUrl'> & { showNotes?: string | null })[],
    ) {
      const ids = older.map(({ showNotes: notes = null, ...episode }) => {
        const id = `episode-${nextId++}`
        olderEpisodes.push({ id, podcastId, enclosureUrl: `https://media.example.com/${id}.mp3`, ...episode })
        showNotes.set(id, notes)
        return id
      })
      keep()
      return ids
    },
    /** The feed drops an older episode it listed, as a publisher trimming its feed does. */
    withdrawOlderEpisode(episodeId: string) {
      removeWhere(olderEpisodes, (episode) => episode.id === episodeId)
      keep()
    },
    // Each hold stops asks being answered, as if slow, until its release, which answers those held.
    holdShowNotes: showNotesAsks.hold,
    releaseShowNotes: showNotesAsks.release,
    holdPublishedChapters: publishedChaptersAsks.hold,
    releasePublishedChapters: publishedChaptersAsks.release,
    // Each fail makes asks fail until its repair.
    failPublishedChapters: publishedChaptersAsks.fail,
    repairPublishedChapters: publishedChaptersAsks.repair,
    holdTranscripts: transcriptAsks.hold,
    releaseTranscripts: transcriptAsks.release,
    failTranscripts: transcriptAsks.fail,
    repairTranscripts: transcriptAsks.repair,
    /** How many times the episode's transcript has reached the backend. */
    transcriptAskedFor: transcriptAsks.askedFor,
    /** How many times the episode's published chapters have reached the backend. */
    publishedChaptersAskedFor: publishedChaptersAsks.askedFor,
    /** The podcast's feed stops answering, for searches of it and for keeping episodes from it. */
    breakFeedOf(podcastId: string) {
      unreachableFeeds.add(podcastId)
    },
    repairFeedOf(podcastId: string) {
      unreachableFeeds.delete(podcastId)
    },
    /** Every search of a feed for episodes so far, oldest first. */
    episodeSearches(): readonly { podcastId: string; term: string }[] {
      return episodeSearches
    },
    /** Searches of feeds stop being answered, as if slow, until `releaseEpisodeSearches`. */
    holdEpisodeSearches() {
      heldEpisodeSearches = []
    },
    /** Answers the searches held, the latest first when `newestFirst`; later ones are answered at once. */
    releaseEpisodeSearches({ newestFirst: latestFirst = false }: { newestFirst?: boolean } = {}) {
      const held = heldEpisodeSearches ?? []
      heldEpisodeSearches = null
      ;(latestFirst ? [...held].reverse() : held).forEach((release) => release())
    },
    /** Listening state saved earlier, by this device or another. */
    seedEpisodeState({
      episodeId,
      podcastId,
      ...state
    }: Omit<EpisodeState, 'queueOrder' | 'addedAt'> & Partial<Pick<EpisodeState, 'queueOrder' | 'addedAt'>>) {
      storeState(episodeId, podcastId, state)
    },
    /** The listening state the backend holds for an episode. */
    savedState(episodeId: string): EpisodeState | undefined {
      const saved = states.get(episodeId)
      if (!saved) return undefined
      const { updatedAt: _updatedAt, ...state } = saved
      return state
    },
    /** Every listening-state change received so far, oldest first. */
    stateWrites(): readonly EpisodeStateChange[] {
      return stateWrites
    },
  })
}

/** Asks that can be held, as if slow on the way, and answered later. */
function heldAsks() {
  let held: (() => void)[] | null = null
  return {
    /** Waits, while asks are held, until they are released. */
    async answered() {
      if (held) await new Promise<void>((release) => held!.push(release))
    },
    /** Asks stop being answered until `release`. */
    hold() {
      held = []
    },
    /** Answers the asks held; later ones are answered at once. */
    release() {
      const waiting = held ?? []
      held = null
      waiting.forEach((answer) => answer())
    },
  }
}

/** Asks for a file an episode's feed points to: counted, and able to be held, or to fail with this message. */
function episodeFileAsks(failure: string) {
  const asks = heldAsks()
  /** Every episode asked about, once for each time, in order. */
  const asked: string[] = []
  let failing = false
  return {
    async ask(episodeId: string) {
      asked.push(episodeId)
      await asks.answered()
      if (failing) throw new Error(failure)
    },
    hold: asks.hold,
    release: asks.release,
    /** Asks fail until `repair`. */
    fail() {
      failing = true
    },
    repair() {
      failing = false
    },
    /** How many times the episode was asked about. */
    askedFor(episodeId: string): number {
      return asked.filter((id) => id === episodeId).length
    },
  }
}

function removeWhere<T>(items: T[], matches: (item: T) => boolean) {
  for (let i = items.length - 1; i >= 0; i--) if (matches(items[i])) items.splice(i, 1)
}

interface Listener<T> {
  connection: Connection
  observer: Observer<T>
}

export type FakeDataApi = ReturnType<typeof fakeDataApi>

/** All that `fakeDataApi` keeps, as JSON. */
interface KeptRecords {
  version: 1
  podcasts: (Podcast & { feedUrl: string })[]
  categories: Category[]
  episodes: Episode[]
  olderEpisodes: Episode[]
  showNotes: [string, string | null][]
  publishedChapters: [string, Chapter[]][]
  transcripts: [string, Cue[]][]
  states: [string, SavedEpisodeState][]
  changeTimes: [string, string][]
  nextId: number
  tick: number
}

/** Stands in for the browser's `localStorage`, one per device: records held in memory. */
class FakeDeviceStorage implements DeviceStorage {
  /** There is no room for anything more. */
  full = false
  #records = new Map<string, string>()

  get(key: string) {
    return this.#records.get(key) ?? null
  }

  set(key: string, value: string) {
    if (this.full) throw new DOMException('No room', 'QuotaExceededError')
    this.#records.set(key, value)
  }

  remove(key: string) {
    this.#records.delete(key)
  }

  keys() {
    return [...this.#records.keys()]
  }
}

/**
 * Stands in for the device: its small records, the network as the browser
 * judges it, and where the playback log is kept. Rendering a fresh `<App>`
 * with new services over the same instance is a relaunch on the same device:
 * records stay.
 */
export class FakeDevice implements Omit<Device, 'playbackLog'> {
  readonly storage = new FakeDeviceStorage()
  /** What the playback log keeps between launches. */
  readonly logText = memoryText()
  #online = true
  #connectivityListeners = new Set<() => void>()

  readonly isOnline = () => this.#online

  readonly watchConnectivity = (listener: () => void) => {
    this.#connectivityListeners.add(listener)
    return () => void this.#connectivityListeners.delete(listener)
  }

  /** The device loses its network, as in airplane mode: the browser says so. */
  goOffline() {
    this.#online = false
    this.#connectivityListeners.forEach((listener) => listener())
  }

  /** The network comes back. */
  goOnline() {
    this.#online = true
    this.#connectivityListeners.forEach((listener) => listener())
  }
}

/**
 * The iPhone app's services, over fakes and not the real ones that
 * `iphoneServices.ts` gives the same `assembleIphoneServices`. They open a page on the native bridge, so building them
 * again over the same one is that page loaded again.
 */
export function fakeIphoneServices({
  auth,
  data,
  native = new FakeNativeBridge(),
  device = new FakeDevice(),
}: {
  auth: AuthService
  data: DataApi
  native?: FakeNativeBridge
  device?: FakeDevice
}): Services {
  return assembleIphoneServices({
    bridge: native.openPage(),
    device,
    logText: device.logText,
    backend: () => ({ auth, data }),
  })
}
