import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useDownloads } from './downloads'
import { DownloadsScreen } from './DownloadsScreen'
import type { EpisodeActions } from './EpisodeRow'
import { formatClock } from './format'
import { SequenceConfirmation } from './SequenceConfirmation'
import { cachedEpisodeOrder, copiedSequence, forgetEpisodeOrder, loadEpisodeOrder, type OrderedEpisode, watchNewReleases } from './episodeOrder'
import { EpisodeScreen } from './EpisodeScreen'
import { type LatestFilter, LatestScreen } from './LatestScreen'
import type { Book } from './books'
import { useBooks } from './useBooks'
import { FAVORITES_SECTION, LibraryScreen, type LibraryView, type OpenSections } from './LibraryScreen'
import { createListeningStore, resumePosition } from './listening'
import { useList } from './lists'
import { readJson, writeJson } from './localCopy'
import { type ScreenSnapshot, type ScreenTransition, screenTransition } from './motion'
import { MiniPlayer, NowPlayingScreen } from './NowPlaying'
import { useOnline } from './online'
import { useOpmlImport } from './opmlImport'
import { usePlayer } from './player'
import { PodcastScreen, type PodcastView } from './PodcastScreen'
import { usePodcastSearch } from './podcastSearch'
import { PreviewScreen } from './PreviewScreen'
import {
  previewFromPlayer,
  type PreviewEpisodeEntry,
  sanitiseViewForStorage,
  trackedEpisode,
  type PreviewEpisodeContext,
} from './previewSession'
import { PullToRefresh } from './PullToRefresh'
import { QueueScreen } from './QueueScreen'
import { type LeftOffsets, ScreenStage } from './ScreenStage'
import { SearchScreen } from './SearchScreen'
import { withSessionMemory } from './sessionMemory'
import { type AccountSettings, SettingsGear, SettingsScreen } from './SettingsScreen'
import { type Tab, TabBar } from './TabBar'
import {
  isPreviewEpisode,
  isPreviewPodcast,
  type DataApi,
  type Device,
  type DeviceStorage,
  type DirectoryPodcast,
  type DownloadsService,
  type Episode,
  type PlayableEpisode,
  type Player,
  type Podcast,
  type PreviewEpisode,
  type Services,
} from './services'
import type { Theme } from './theme'
import { tellUpcoming } from './upcoming'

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

/** Where the episode last loaded in the player is kept, for the next launch to have it ready. */
const LAST_EPISODE_KEY = 'lastEpisode'

/** The episode last loaded on this device, if one is kept and looks whole. */
function storedLastEpisode(storage: DeviceStorage): PlayableEpisode | undefined {
  const episode = readJson<PlayableEpisode>(storage, LAST_EPISODE_KEY)
  return hasStrings(episode, 'id', 'podcastId', 'title', 'enclosureUrl') && !isPreviewEpisode(episode) ? episode : undefined
}

/** Where the screens the listener was on are kept while the app is hidden, for a launch that follows. */
const VIEW_KEY = 'view'

/** Which screens the listener is on. */
interface View {
  screen: Screen
  nowPlayingOpen: boolean
  bookLoaded?: boolean
  libraryView: LibraryView
  podcastView: PodcastView
}

const hasStrings = <K extends string>(value: unknown, ...fields: K[]): value is Record<K, string> & Record<string, unknown> =>
  typeof value === 'object' && value !== null && fields.every((field) => typeof (value as Record<string, unknown>)[field] === 'string')

function isMainScreen(value: unknown): value is MainScreen {
  if (!hasStrings(value, 'name')) return false
  const { name, from } = value
  if (name === 'podcast') {
    return hasStrings(value, 'podcastId') && (from === undefined || from === 'library' || from === 'search')
  }
  return Object.hasOwn(BACK_LABELS, name)
}

function isScreen(value: unknown): value is Screen {
  if (!hasStrings(value, 'name') || value.name !== 'episode') return isMainScreen(value)
  const { episode, from, fromNowPlaying } = value
  return (
    hasStrings(episode, 'id', 'podcastId', 'title', 'enclosureUrl') &&
    !isPreviewPodcast(episode.podcastId) &&
    isMainScreen(from) &&
    typeof fromNowPlaying === 'boolean'
  )
}

/**
 * The screens the listener was on when the app was last hidden, if it never
 * showed again: iOS closed it in the background, and this launch is the
 * listener coming back to it.
 */
function storedView(storage: DeviceStorage): View | undefined {
  const view = readJson<Partial<View>>(storage, VIEW_KEY)
  if (typeof view !== 'object' || view === null || !isScreen(view.screen)) return undefined
  return {
    screen: view.screen,
    nowPlayingOpen: view.nowPlayingOpen === true,
    bookLoaded: view.bookLoaded === true,
    libraryView: view.libraryView === 'inProgress' || view.libraryView === 'audiobooks' ? view.libraryView : 'podcasts',
    podcastView: view.podcastView === 'recentlyAdded' ? 'recentlyAdded' : 'episodes',
  }
}

/** The screen each tab opens. */
const tabScreens: Record<Tab, Screen> = {
  library: { name: 'library' },
  latest: { name: 'latest' },
  queue: { name: 'queue' },
  downloads: { name: 'downloads' },
  search: { name: 'search' },
}

/** The screens that pulling down from the top refreshes: those a tab opens, but search, whose results are its own. */
const PULL_TO_REFRESH: ReadonlySet<Screen['name']> = new Set(['library', 'latest', 'queue', 'downloads'])

/** A screen a tab or another screen leads to; an episode's own screen is opened over one of these. */
type MainScreen =
  | { name: 'podcast'; podcastId: string; from?: 'library' | 'search' }
  | { name: 'preview'; podcast: DirectoryPodcast }
  | { name: Tab | 'settings' }

/** What an episode's back button calls the screen it returns to; a podcast or preview goes by its title. The library lists episodes in progress. */
const BACK_LABELS: Record<Exclude<MainScreen['name'], 'podcast' | 'preview'>, string> = {
  latest: 'Latest episodes',
  library: 'In Progress',
  queue: 'Queue',
  search: 'Search',
  downloads: 'Downloads',
  settings: 'Settings',
}

type EpisodePreview = PreviewEpisodeContext & { showNotes: string | null }

type Screen =
  | MainScreen
  /**
   * One episode, with its show notes. Going back returns to the screen it was
   * opened from or, opened from now playing, to now playing over that screen.
   */
  | {
      name: 'episode'
      episode: Episode
      from: MainScreen
      fromNowPlaying: boolean
      /** Present for a preview episode: carries its in-memory show notes and podcast metadata. */
      preview?: EpisodePreview
    }

export function SignedInApp({
  books,
  data: dataApi,
  player,
  device,
  downloads: downloadsService,
  account,
  onSignOut,
  sessionExpired = false,
  onSignIn,
  theme,
  onChooseTheme,
}: {
  books?: Services['books']
  data: DataApi
  player: Player
  device: Device
  downloads: DownloadsService
  account?: AccountSettings
  /** Whether it has been done. */
  onSignOut: () => Promise<boolean>
  /** The session has expired and can't be renewed: nothing syncs until the listener signs in again. */
  sessionExpired?: boolean
  /** Takes the listener to sign in again. */
  onSignIn?: () => void
  /** The theme chosen on this device. */
  theme: Theme
  onChooseTheme: (theme: Theme) => void
}) {
  // What is fetched from an episode's files is remembered while signed in: this
  // screen goes, and the memory with it, on signing out.
  const backend = useMemo(() => withSessionMemory(dataApi), [dataApi])
  // A fresh copy of the data API after each refresh, so every screen's live
  // observations, which start over when it changes, fetch again whatever
  // they missed (as while iOS had the app suspended).
  const [refreshed, setRefreshed] = useState<{ of: DataApi; data: DataApi } | null>(null)
  const data = refreshed?.of === backend ? refreshed.data : backend
  // iOS closes an app left in the background whenever it likes, and loads it
  // afresh when the listener comes back: it then opens where they were.
  const [restored] = useState(() => storedView(device.storage))
  // Once, though React may run effects twice while developing.
  const toldLog = useRef(false)
  useEffect(() => {
    if (toldLog.current) return
    toldLog.current = true
    // The screens only know that they were left hidden, whoever ended the app. Native code says what iOS tells of that.
    device.playbackLog.record(restored ? 'screens restored as they were left' : 'screens not restored')
  }, [device.playbackLog, restored])
  const [screen, setScreen] = useState<Screen>(restored?.screen ?? tabScreens.latest)
  /** The next screen to show is one the listener is going back to, rather than opening. */
  const [goingBack, setGoingBack] = useState(false)
  // In memory only, here and in the Latest filter below: a launch starts afresh, and signing out forgets both.
  const [leftAt] = useState<LeftOffsets>(() => new Map())
  const [latestFilter, setLatestFilter] = useState<LatestFilter>('all')
  /** Now playing takes the place of the current screen; closing it goes back there. */
  const [nowPlayingOpen, setNowPlayingOpen] = useState<boolean | 'book'>(
    restored?.nowPlayingOpen && restored.bookLoaded ? 'book' : restored?.nowPlayingOpen ?? false,
  )
  // While suspended the live subscription may miss a replacement or clear.
  const [foreground, setForeground] = useState(0)
  const library = useMemo(() => ({ data, foreground }), [data, foreground])
  const podcasts = useList(library, data.observePodcasts)
  const podcastById = useMemo(() => {
    const byId = new Map(podcasts.status === 'loaded' ? podcasts.items.map((p) => [p.id, p]) : [])
    return (id: string) => byId.get(id)
  }, [podcasts])
  const categories = useList(data, data.observeCategories)
  // Here rather than on the library, so a category opened stays open while the listener visits a podcast.
  // Favorites start open; the rest closed.
  const [openSections, setOpenSections] = useState<OpenSections>(() => new Set([FAVORITES_SECTION]))
  // Here too, so the library opens on the same view on coming back to it.
  const [libraryView, setLibraryView] = useState<LibraryView>(restored?.libraryView ?? 'podcasts')
  const [listening] = useState(() => createListeningStore(backend, device.storage))
  const online = useOnline(device)
  const shelf = useBooks(books, online, player)
  // Here rather than on the library, so an import carries on while the listener goes elsewhere.
  const opmlImport = useOpmlImport(backend)
  // Here rather than on Search, so navigating to a show or preview and coming back preserves results.
  const podcastSearch = usePodcastSearch(data)
  // In-memory metadata for preview episodes played or opened during this session (cleared on sign-out).
  const [previews] = useState(() => new Map<string, PreviewEpisodeEntry>())
  const podcastByIdRef = useRef(podcastById)
  useLayoutEffect(() => {
    podcastByIdRef.current = podcastById
  }, [podcastById])
  const toPlayableFor = useCallback(
    (
      { id, podcastId, title, enclosureUrl, durationSeconds, hasTranscript, needsKeep }: OrderedEpisode,
      lookup: (id: string) => Podcast | undefined,
    ): PlayableEpisode => {
      const episode = { id, podcastId, title, enclosureUrl, durationSeconds }
      if (isPreviewPodcast(podcastId)) {
        const entry = previews.get(id)
        return { ...episode, podcastTitle: entry?.podcastTitle ?? null, artworkUrl: entry?.artworkUrl ?? null, preview: true }
      }
      const podcast = lookup(podcastId)
      return {
        ...episode,
        podcastTitle: podcast?.title ?? null,
        artworkUrl: podcast?.artworkUrl ?? null,
        ...(hasTranscript ? { hasTranscript: true } : {}),
        ...(needsKeep && { needsKeep }),
      }
    },
    [previews],
  )
  const toPlayable = useCallback(
    (episode: OrderedEpisode): PlayableEpisode => toPlayableFor(episode, podcastByIdRef.current),
    [toPlayableFor],
  )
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

  const downloads = useDownloads(downloadsService)
  // An open episode may have fetched its notes and chapters before it was kept.
  const [kept, setKept] = useState<string>()
  const episodeData = useMemo(() => kept ? { ...data } : data, [data, kept])
  const [missingOrder, setMissingOrder] = useState<string>()
  const { state: playerState, position } = usePlayer(player, {
    orderMissing: setMissingOrder,
    subscriptionEnded(id) {
      setMissingOrder(previous => previous === id ? undefined : previous)
      setStartFrom(start => start?.episode.podcastId === id ? null : start)
      setReplacement(choice => choice?.episode.podcastId === id ? null : choice)
      if (storedLastEpisode(device.storage)?.podcastId === id) device.storage.remove(LAST_EPISODE_KEY)
      listening.forgetPodcast(id)
    },
    saveSequence: backend.saveSequence,
    async keepReached({ podcastId, id }) {
      if (!device.isOnline() || await backend.keepEpisode(podcastId, id, { ifMissing: true }) !== 'kept') return false
      setKept(id)
      return true
    },
    bookChanged: shelf.bookChanged,
    saveListeningState({ id, podcastId }, { positionSeconds, played }, changedAt) {
      if (isPreviewPodcast(podcastId)) return
      listening.update(id, podcastId, played ? { positionSeconds, played } : { positionSeconds }, changedAt)
    },
    takenFromQueue: ({ id, podcastId }, changedAt) => {
      if (isPreviewPodcast(podcastId)) return
      listening.update(id, podcastId, { queueOrder: null }, changedAt)
    },
    localCopyOf: downloads.localCopy,
    whenSaved: listening.whenSaved,
    whenQueueKnown: listening.whenQueueKnown,
    resumeFrom: (episodeId) => resumePosition(listening.get(episodeId)),
  })
  useEffect(() => {
    if (podcasts.status === 'loaded') player.syncSequences(podcasts.items)
  }, [player, podcasts])
  const showId = screen.name === 'podcast' ? screen.podcastId : undefined
  const place = useSyncExternalStore(player.subscribe, () => showId ? player.sequencePlace(showId) : undefined)
  const lastFetchedAt = showId && podcastById(showId)?.lastFetchedAt
  // A locked advance can outlive both the page and its full-order cache.
  // Recover independently of navigation. Never substitute an ordinary cue.
  const restoring = playerState.episode || playerState.book ? undefined : missingOrder
  const restorePlace = useSyncExternalStore(player.subscribe, () => restoring ? player.sequencePlace(restoring) : undefined)
  const [releases, setReleases] = useState<{ after: typeof place; checkpoint: OrderedEpisode; episodes: OrderedEpisode[] }>()
  const [retryOrder, setRetryOrder] = useState(0)
  const [unavailable, setUnavailable] = useState<{ after: typeof place; saved?: Episode }>()
  useEffect(() => {
    if (!restoring || !restorePlace || !online || startFrom) return
    return watchNewReleases(data, device.storage, restoring, restorePlace.episodeId, (episodes, current) => {
      setReleases({ after: restorePlace, episodes, checkpoint: current })
      player.restoreInOrder(toPlayable(current), episodes.map(toPlayable))
      setMissingOrder(undefined)
    }, saved => setUnavailable({ after: restorePlace, saved }))
  }, [restoring, restorePlace, startFrom, online, data, device, player, toPlayable, retryOrder])
  useEffect(() => {
    if (!online || !showId || !place || startFrom || showId === restoring) return
    if (place.sequenceState !== 'caughtUp' && copiedSequence(device.storage, showId, place.episodeId)) return
    // Only a complete lookup may replace the cached offer. Refresh never selects audio.
    return watchNewReleases(data, device.storage, showId, place.episodeId, (episodes, current) => {
      setReleases({ after: place, episodes, checkpoint: current })
    }, saved => setUnavailable({ after: place, saved }))
  }, [data, device, online, showId, place, lastFetchedAt, startFrom, retryOrder, restoring])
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
  const unavailablePlace = place && place.sequenceState !== 'caughtUp' && (unavailable?.after === place || !online)
    ? {
        episode: (unavailable?.after === place && unavailable.saved) || { title: 'Saved episode', durationSeconds: null },
        position: place.position,
        retry: () => setRetryOrder(n => n + 1),
      }
    : undefined
  const loaded = playerState.episode
  // After `usePlayer`, which connects the player: disconnecting it empties what it was told.
  const upcomingRef = useRef<ReturnType<typeof tellUpcoming> | null>(null)
  useEffect(() => {
    const handle = tellUpcoming(player, listening, downloads, toPlayable)
    upcomingRef.current = handle
    return () => {
      upcomingRef.current = null
      handle.stop()
    }
  }, [player, listening, downloads, toPlayable])
  useEffect(() => {
    upcomingRef.current?.refresh()
  }, [podcastById])

  // The episode loaded when the app last closed is ready to play again, paused
  // where the listener left it, its file already loaded so it starts at once.
  const [lastEpisode] = useState(() => restored?.bookLoaded ? undefined : storedLastEpisode(device.storage))
  useEffect(() => {
    if (lastEpisode) player.cue(lastEpisode, resumePosition(listening.get(lastEpisode.id)) ?? 0)
  }, [player, listening, lastEpisode])
  const trackedLoaded = trackedEpisode(loaded)
  useEffect(() => {
    if (trackedLoaded) writeJson(device.storage, LAST_EPISODE_KEY, trackedLoaded)
    else if (playerState.book) device.storage.remove(LAST_EPISODE_KEY)
  }, [device.storage, trackedLoaded, playerState.book])

  // The queue is kept current for as long as the app is open, so the player
  // is told of an episode queued on another device in time to move on to it.
  useEffect(() => listening.watchQueue(), [listening])

  // Keep the loaded episode's state current wherever the listener is, so a
  // position saved on another device reaches it. Preview episodes are ephemeral
  // and never observed in the backend.
  const loadedPodcast = trackedLoaded?.podcastId
  const loadedId = trackedLoaded?.id ?? null
  useEffect(() => loadedPodcast === undefined ? undefined : listening.watch(loadedPodcast), [listening, loadedPodcast])
  useEffect(() => {
    if (loadedId === null) return
    let last: number | null | undefined = undefined
    const adoptIfChanged = () => {
      const next = resumePosition(listening.get(loadedId))
      if (next !== last) {
        last = next
        if (next !== null) player.adoptSavedPosition(loadedId, next)
      }
    }
    adoptIfChanged()
    return listening.subscribe(adoptIfChanged)
  }, [listening, player, loadedId])

  // Changes made offline, in this launch or an earlier one, go to the backend
  // as soon as it may be reachable.
  useEffect(() => {
    listening.sendUnsynced()
    return device.watchConnectivity(() => {
      if (device.isOnline()) listening.sendUnsynced()
    })
  }, [listening, device])

  // Live updates can be missed while the app is in the background (iOS
  // suspends it), so catch up on what other devices saved when it comes back.
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        listening.refresh()
        setForeground(count => count + 1)
      }
    }
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => document.removeEventListener('visibilitychange', refreshIfVisible)
  }, [listening])

  const toggleSection = useCallback(
    (section: string) =>
      setOpenSections((open) => {
        const next = new Set(open)
        if (!next.delete(section)) next.add(section)
        return next
      }),
    [],
  )

  /**
   * Stops any episode of the podcast playing, so it saves no position while
   * the backend removes it, then, once removed, forgets the listener's place
   * in its episodes. Playback stays stopped if removing fails.
   */
  async function unsubscribe(podcastId: string) {
    if (startFrom?.episode.podcastId === podcastId) setStartFrom(null)
    if (player.getState().episode?.podcastId === podcastId) stopPlayer()
    player.forgetPodcast(podcastId)
    forgetEpisodeOrder(device.storage, podcastId)
    await data.unsubscribe(podcastId)
    listening.forgetPodcast(podcastId)
    void downloads.removePodcast(podcastId)
    podcastSearch.forgetSubscribedPodcast(podcastId)
    setScreen({ name: 'library' })
  }

  function openBook(book: Book, play?: boolean) {
    setStartFrom(null)
    setOrderFailed(false)
    player.openBook(book, { play, place: shelf.places.get(book.id) })
    setNowPlayingOpen('book')
  }

  /** Deletes the episode's download, first stopping it if it is playing, as it may be playing the copy. */
  function removeDownload(episodeId: string) {
    if (player.getState().episode?.id === episodeId) stopPlayer()
    void downloads.remove(episodeId)
  }

  /** Stops and unloads the player, and forgets the episode, so the next launch doesn't have it ready either. */
  function stopPlayer() {
    player.stop()
    device.storage.remove(LAST_EPISODE_KEY)
  }

  /** What the open podcast's episodes are searched for. Here, so it is still there on coming back from one of its episodes. */
  const [episodeSearch, setEpisodeSearch] = useState('')
  /** Which of the open podcast's tabs shows. Here for the same reason. */
  const [podcastView, setPodcastView] = useState<PodcastView>(restored?.podcastView ?? 'episodes')

  // Kept only while the app is hidden: one closed in plain sight was closed by
  // the listener, and opens on Latest.
  // Only native audio can restore a book. Keep no book metadata in the screen snapshot.
  const showingNowPlaying = nowPlayingOpen === 'book'
    ? !!playerState.book
    : nowPlayingOpen && !!(playerState.episode || playerState.book)
  const showingSequenceError = showingNowPlaying && playerState.episode && playerState.failed && playerState.mode.kind === 'sequence'
  const view = useRef<View>({ screen, nowPlayingOpen: showingNowPlaying, libraryView, podcastView })
  useEffect(() => {
    view.current = { screen, nowPlayingOpen: showingNowPlaying, libraryView, podcastView }
  }, [screen, showingNowPlaying, libraryView, podcastView])
  useEffect(() => {
    const keepWhileHidden = () => {
      if (document.visibilityState === 'hidden') {
        const { book, episode } = player.getState()
        const snapshot = book ? { ...view.current, bookLoaded: true } : view.current
        writeJson(device.storage, VIEW_KEY, sanitiseViewForStorage(snapshot, episode, { name: 'search' }))
      } else device.storage.remove(VIEW_KEY)
    }
    // Showing now, so what an earlier launch kept has served.
    keepWhileHidden()
    document.addEventListener('visibilitychange', keepWhileHidden)
    return () => document.removeEventListener('visibilitychange', keepWhileHidden)
  }, [device.storage, player])
  const openPodcast = useCallback((podcastId: string, from: 'library' | 'search' = 'library') => {
    setEpisodeSearch('')
    setPodcastView('episodes')
    setScreen({ name: 'podcast', podcastId, from })
  }, [])

  const { markSubscribed } = podcastSearch
  const handleSubscribedFromPreview = useCallback(
    (feedUrl: string, podcastId: string) => {
      markSubscribed(feedUrl, podcastId)
      openPodcast(podcastId, 'search')
    },
    [markSubscribed, openPodcast],
  )

  /**
   * Catches up on everything: what other devices saved, and the library and
   * episodes as the backend has them, then asks for every podcast's feed to be
   * fetched now rather than at the next hourly refresh. New episodes arrive
   * as each refresh finds them. Throws if any podcast couldn't be asked, or
   * at once when offline, leaving what is shown as it is.
   */
  async function refreshAll() {
    if (screen.name === 'library' && libraryView === 'audiobooks') return shelf.refresh()
    if (!device.isOnline()) throw new Error('Offline')
    listening.refresh()
    setRefreshed({ of: backend, data: { ...backend } })
    const podcastIds = podcasts.status === 'loaded' ? podcasts.items.map((podcast) => podcast.id) : []
    const asked = await Promise.allSettled(podcastIds.map((podcastId) => backend.refreshPodcast(podcastId)))
    if (asked.some((result) => result.status === 'rejected')) throw new Error('Some podcasts could not be refreshed')
  }

  const playEpisode = useCallback((episode: Episode) => {
    setStartFrom(null)
    setOrderFailed(false)
    const preview = isPreviewPodcast(episode.podcastId)
    player.play(toPlayable(episode), preview ? 0 : resumePosition(listening.get(episode.id)) ?? 0)
    if (!preview) listening.dequeue(episode.id)
  }, [listening, player, toPlayable])

  const rememberPreview = useCallback((episode: PreviewEpisode, context: PreviewEpisodeContext) => {
    previews.set(episode.id, { episode, ...context })
  }, [previews])

  /** Plays a preview episode ephemerally and remembers its in-memory metadata for Now Playing. */
  function playPreviewEpisode(episode: PreviewEpisode, context: PreviewEpisodeContext) {
    rememberPreview(episode, context)
    playEpisode(episode)
  }

  /** Seeks the notes' episode, preserving pause if loaded, or starts it at that point. One that failed is tried again from there. */
  const seekEpisode = useCallback((episode: Episode, seconds: number) => {
    setStartFrom(null)
    setOrderFailed(false)
    const current = player.getState()
    if (current.episode && current.episode.id === episode.id) {
      player.seekTo(seconds)
      if (current.failed) player.resume()
      if (current.mode.kind !== 'ordinary') return
    } else player.play(toPlayable(episode), seconds)
    if (!isPreviewPodcast(episode.podcastId)) listening.dequeue(episode.id)
  }, [listening, player, toPlayable])

  const under = screen.name === 'episode' ? screen.from : screen
  const underRef = useRef(under)
  useLayoutEffect(() => {
    underRef.current = under
  }, [under])
  const openEpisode = useCallback((episode: Episode, fromNowPlaying = false, preview?: EpisodePreview) => {
    setScreen({ name: 'episode', episode, from: underRef.current, fromNowPlaying, preview })
    setNowPlayingOpen(false)
  }, [])

  const onPlayFromHere = useCallback((episode: Episode) => {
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

  const setAdded = useCallback(
    ({ id, podcastId }: Episode, added: boolean) =>
      listening.update(id, podcastId, { addedAt: added ? new Date().toISOString() : null }),
    [listening],
  )

  const playingId = playerState.episode && playerState.playing ? playerState.episode.id : null
  const episodeActions = useMemo<EpisodeActions>(() => ({
    listening,
    podcastOf: podcastById,
    downloads,
    playingId,
    online,
    onPlay: playEpisode,
    onPlayFromHere,
    player,
    onOpen: openEpisode,
    setAdded,
  }), [listening, podcastById, downloads, playingId, online, playEpisode, onPlayFromHere, player, openEpisode, setAdded])

  /** Opens a preview episode's show notes over the preview screen or now playing. */
  function openPreviewEpisode(episode: PreviewEpisode, context: PreviewEpisodeContext, fromNowPlaying = false) {
    rememberPreview(episode, context)
    const { showNotes, ...rest } = episode
    openEpisode(rest, fromNowPlaying, { showNotes, ...context })
  }

  /** Goes back to a screen under this one, where the listener left it. `setScreen` alone opens one at its top. */
  function goBackTo(screen: Screen) {
    setGoingBack(true)
    setScreen(screen)
  }

  function openTab(name: Tab) {
    // Already showing, it is no new screen, to start at its top by itself.
    if (screen.name === name && window.scrollY !== 0) window.scrollTo(0, 0)
    setScreen(tabScreens[name])
  }

  function openQueue() {
    setNowPlayingOpen(false)
    setScreen({ name: 'queue' })
  }

  /**
   * The tab the current screen belongs to: a podcast belongs to Library (or
   * Search when opened from there), and an episode is where it was opened from.
   * Settings, opened from the top, is in none.
   */
  const tab: Tab | null =
    under.name === 'settings'
      ? null
      : under.name === 'preview'
        ? 'search'
        : under.name === 'podcast'
          ? under.from === 'search'
            ? 'search'
            : 'library'
          : under.name

  const screenKey = showingNowPlaying
    ? 'now-playing'
    : screen.name === 'podcast'
      ? `podcast:${screen.podcastId}`
      : screen.name === 'preview'
        ? `preview:${screen.podcast.feedUrl}`
        : screen.name === 'episode'
          ? `episode:${screen.episode.id}`
          : screen.name

  const snapshot: ScreenSnapshot = {
    nowPlayingOpen: showingNowPlaying,
    screenName: screen.name,
    tab,
    fromNowPlaying: screen.name === 'episode' ? screen.fromNowPlaying : undefined,
  }
  const [nav, setNav] = useState<{
    key: string
    screen: Screen
    snapshot: ScreenSnapshot
    transition: ScreenTransition
    returning: boolean
  }>({
    key: screenKey,
    screen,
    snapshot,
    transition: 'none',
    returning: false,
  })
  if (screenKey !== nav.key) {
    // Now playing also closes by itself, when nothing is left to play.
    const closedNowPlaying = nav.snapshot.nowPlayingOpen && !showingNowPlaying && nav.screen === screen
    setNav({
      key: screenKey,
      screen,
      snapshot,
      transition: screenTransition(nav.snapshot, snapshot),
      returning: goingBack || closedNowPlaying,
    })
    setGoingBack(false)
  }
  useLayoutEffect(() => {
    // A tab's own screen, or Settings, has none under it to go back to.
    if (Object.hasOwn(BACK_LABELS, screenKey)) leftAt.clear()
  }, [screenKey, leftAt])
  const returningFromNowPlaying = nav.transition === 'sheet-down'

  let content
  if (showingNowPlaying && (playerState.episode || playerState.book)) {
    const loadedEpisode = playerState.episode
    const preview = loadedEpisode && isPreviewEpisode(loadedEpisode) ? previewFromPlayer(loadedEpisode, previews) : undefined
    content = (
      <NowPlayingScreen
        shelf={shelf}
        data={episodeData}
        state={playerState}
        position={position}
        player={player}
        online={online}
        onClose={() => setNowPlayingOpen(false)}
        // The player doesn't keep when an episode came out, so its screen goes without the date.
        onOpenShowNotes={() => {
          if (!loadedEpisode) return
          if (preview) {
            const { episode, podcastTitle, artworkUrl } = preview
            openPreviewEpisode(episode, { podcastTitle, artworkUrl }, true)
          } else {
            const { id, podcastId, title, durationSeconds, enclosureUrl, hasTranscript } = loadedEpisode
            openEpisode({ id, podcastId, title, durationSeconds, enclosureUrl, hasTranscript, publishedAt: null }, true)
          }
        }}
        onOpenQueue={openQueue}
        preview={preview?.episode}
      />
    )
  } else if (screen.name === 'queue') {
    content = <QueueScreen actions={episodeActions} />
  } else if (screen.name === 'episode') {
    const { episode, from, fromNowPlaying, preview } = screen
    content = (
      <EpisodeScreen
        key={episode.id}
        data={episodeData}
        episode={episode}
        artworkUrl={preview?.artworkUrl ?? podcastById(episode.podcastId)?.artworkUrl ?? null}
        podcastTitle={preview?.podcastTitle ?? podcastById(episode.podcastId)?.title}
        actions={episodeActions}
        backLabel={
          fromNowPlaying
            ? 'Now Playing'
            : from.name === 'podcast'
              ? (podcastById(from.podcastId)?.title ?? 'Podcast')
              : from.name === 'preview'
                ? (preview?.podcastTitle ?? from.podcast.title)
                : BACK_LABELS[from.name]
        }
        onBack={() => {
          goBackTo(from)
          if (fromNowPlaying) setNowPlayingOpen(true)
        }}
        onSeek={seekEpisode}
        preview={preview ? { showNotes: preview.showNotes } : undefined}
      />
    )
  } else if (screen.name === 'latest') {
    content = <LatestScreen data={data} actions={episodeActions} filter={latestFilter} onSelectFilter={setLatestFilter} />
  } else if (screen.name === 'downloads') {
    content = <DownloadsScreen actions={episodeActions} onRemove={removeDownload} shelf={shelf} onOpenBook={openBook} />
  } else if (screen.name === 'settings') {
    content = (
      <SettingsScreen
        shelf={shelf}
        theme={theme}
        onChooseTheme={onChooseTheme}
        playbackLog={device.playbackLog}
        account={account}
        onSignOut={async () => (await shelf.disconnect()) && onSignOut()}
      />
    )
  } else if (screen.name === 'search') {
    content = (
      <SearchScreen
        data={data}
        inLibrary={(id) => podcasts.status !== 'loaded' || podcastById(id) !== undefined}
        search={podcastSearch}
        onOpenPodcast={(podcastId) => openPodcast(podcastId, 'search')}
        onOpenPreview={(podcast) => setScreen({ name: 'preview', podcast })}
      />
    )
  } else if (screen.name === 'preview') {
    content = (
      <PreviewScreen
        key={screen.podcast.feedUrl}
        data={data}
        podcast={screen.podcast}
        online={online}
        onBack={() => goBackTo({ name: 'search' })}
        onSubscribed={handleSubscribedFromPreview}
        onOpenEpisode={openPreviewEpisode}
        onPlayEpisode={playPreviewEpisode}
        onPause={player.pause}
        isPlaying={(id) => id === playingId}
      />
    )
  } else if (screen.name === 'podcast') {
    content = (
      <PodcastScreen
        data={data}
        podcastId={screen.podcastId}
        podcast={podcastById(screen.podcastId)}
        categories={categories.status === 'loaded' ? categories.items : undefined}
        view={podcastView}
        onSelectView={setPodcastView}
        searchTerm={episodeSearch}
        onSearchTermChange={setEpisodeSearch}
        backLabel={screen.from === 'search' ? 'Search' : 'Library'}
        onBack={() => goBackTo(screen.from === 'search' ? { name: 'search' } : { name: 'library' })}
        onSettings={() => setScreen({ name: 'settings' })}
        onUnsubscribe={() => unsubscribe(screen.podcastId)}
        sequence={sequence ?? unavailablePlace}
        sequenceActive={playerState.episode !== null && playerState.episode.podcastId === screen.podcastId &&
          playerState.mode.kind === 'sequence' && playerState.playing && !playerState.loading}
        onClear={() => {
          if (startFrom?.episode.podcastId === screen.podcastId) setStartFrom(null)
          player.clearSequence(screen.podcastId)
        }}
        onContinue={() => {
          if (!sequence) return
          setStartFrom(null)
          setOrderFailed(false)
          if (sequence.newRelease) player.playInOrder(sequence.episode, sequence.following)
          else player.continueInOrder(sequence.episode, sequence.following)
          setNowPlayingOpen(true)
        }}
        actions={episodeActions}
      />
    )
  } else {
    content = (
      <LibraryScreen
        shelf={shelf}
        onOpenBook={openBook}
        view={libraryView}
        onSelectView={setLibraryView}
        podcasts={podcasts}
        categories={categories}
        openSections={openSections}
        onToggleSection={toggleSection}
        data={data}
        episodeActions={episodeActions}
        onOpenPodcast={openPodcast}
        opmlImport={opmlImport.state}
        onImportOpml={(file) => void opmlImport.importFile(file)}
      />
    )
  }

  return (
    <div
      className={
        showingNowPlaying
          ? 'app-shell'
          : playerState.episode || playerState.book
            ? 'app-shell with-tab-bar with-mini-player'
            : 'app-shell with-tab-bar'
      }
    >
      {replacement && (
        <SequenceConfirmation
          title={`Start from ${replacement.episode.title}?`}
          detail={replacement.detail}
          onCancel={() => setReplacement(null)}
          onConfirm={() => {
            setReplacement(null)
            setOrderFailed(false)
            setStartFrom(requestedStart(player, replacement.episode))
          }}
        />
      )}
      <PullToRefresh enabled={!showingNowPlaying && PULL_TO_REFRESH.has(screen.name)} onRefresh={refreshAll}>
        <div className="notices">
          {restorePlace && restoring !== showId && !startFrom && (!online || unavailable?.after === restorePlace) && (
            <section className="now-playing-card sequence-error" role="alert">
              <h2>Couldn’t load the episodes in order</h2>
              <p>Your place is saved at {formatClock(restorePlace.position)}.</p>
              <button type="button" className="primary" onClick={() => setRetryOrder(n => n + 1)}>Retry</button>
            </section>
          )}
          {startFrom && (orderFailed ? (
            <section className="now-playing-card sequence-error" role="alert">
              <h2>Couldn’t load the episodes in order</h2>
              <p>Your place hasn’t changed. Try again to start from {startFrom.episode.title}.</p>
              <button type="button" className="primary" autoFocus onClick={() => setOrderFailed(false)}>Retry</button>
            </section>
          ) : <p role="status">Finding episodes…</p>)}
          {!online && !showingSequenceError && (
            <p className="connection-notice" role="status">
              You’re offline. Downloaded episodes and audiobooks still play, and what you play syncs when you’re back online.
            </p>
          )}
          {online && sessionExpired && (
            <section className="connection-notice" role="status" aria-label="Session expired">
              <p>Sign in again to sync what you play on this device.</p>
              <button type="button" onClick={onSignIn}>
                Sign in
              </button>
            </section>
          )}
        </div>
        <ScreenStage key={screenKey} name={screenKey} returning={nav.returning} leftAt={leftAt} transition={nav.transition}>
          {content}
        </ScreenStage>
      </PullToRefresh>
      {/* Subscribed shows have their own Settings button in the navigation row. */}
      {!showingNowPlaying && screen.name !== 'podcast' && (
        <SettingsGear
          current={screen.name === 'settings'}
          returning={returningFromNowPlaying}
          onOpen={() => setScreen({ name: 'settings' })}
        />
      )}
      {!showingNowPlaying && (
        <div className="bottom-bars" data-returning={returningFromNowPlaying || undefined}>
          {(playerState.episode || playerState.book) && (
            <MiniPlayer shelf={shelf} position={position} state={playerState} player={player} onOpen={() => setNowPlayingOpen(true)} />
          )}
          <TabBar current={tab} onSelect={openTab} />
        </div>
      )}
    </div>
  )
}
