import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDownloads } from './downloads'
import { DownloadsScreen } from './DownloadsScreen'
import type { EpisodeActions } from './EpisodeRow'
import { EpisodeScreen } from './EpisodeScreen'
import { forgetKeptPlace, keepPlace, takeKeptPlace } from './keptPlace'
import { LatestScreen } from './LatestScreen'
import { FAVORITES_SECTION, LibraryScreen, type LibraryView, type OpenSections } from './LibraryScreen'
import { createListeningStore, resumePosition, useEpisodeStates } from './listening'
import { readJson, writeJson } from './localCopy'
import { MiniPlayer, NowPlayingScreen } from './NowPlaying'
import { useOnline } from './online'
import { useOpmlImport } from './opmlImport'
import { SCREENS_RESTORED } from './playbackLog'
import { usePlayer } from './player'
import { PodcastScreen, type PodcastView } from './PodcastScreen'
import { usePodcastSearch } from './podcastSearch'
import { PreviewScreen, type PreviewEpisodeContext } from './PreviewScreen'
import { PullToRefresh } from './PullToRefresh'
import { QueueScreen } from './QueueScreen'
import { SearchScreen } from './SearchScreen'
import { withSessionMemory } from './sessionMemory'
import { SettingsPill, SettingsScreen } from './SettingsScreen'
import { type Tab, TabBar } from './TabBar'
import { UpdateBanner } from './UpdateBanner'
import {
  isPreviewEpisode,
  isPreviewPodcast,
  type Category,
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
  type SaveListeningState,
} from './services'
import type { Theme } from './theme'
import { tellUpcoming } from './upcoming'

/** Where the episode last loaded in the player is kept, for the next launch to have it ready. */
const LAST_EPISODE_KEY = 'lastEpisode'

/** The episode last loaded on this device, if one is kept and looks whole. */
function storedLastEpisode(storage: DeviceStorage): PlayableEpisode | undefined {
  const episode = readJson<PlayableEpisode>(storage, LAST_EPISODE_KEY)
  const whole =
    typeof episode === 'object' &&
    episode !== null &&
    typeof episode.id === 'string' &&
    typeof episode.podcastId === 'string' &&
    typeof episode.title === 'string' &&
    typeof episode.enclosureUrl === 'string' &&
    !isPreviewEpisode(episode)
  return whole ? episode : undefined
}

/** Where the screens the listener was on are kept while the app is hidden, for a launch that follows. */
const VIEW_KEY = 'view'

/** Which screens the listener is on. */
interface View {
  screen: Screen
  nowPlayingOpen: boolean
  libraryView: LibraryView
  podcastView: PodcastView
}

const hasStrings = (value: unknown, ...fields: string[]): boolean =>
  typeof value === 'object' && value !== null && fields.every((field) => typeof (value as Record<string, unknown>)[field] === 'string')

function isMainScreen(value: unknown): value is MainScreen {
  if (!hasStrings(value, 'name')) return false
  const { name } = value as { name: string }
  if (name === 'podcast') {
    const { from } = value as { from?: unknown }
    return hasStrings(value, 'podcastId') && (from === undefined || from === 'library' || from === 'search')
  }
  return Object.hasOwn(BACK_LABELS, name)
}

function isScreen(value: unknown): value is Screen {
  if (!hasStrings(value, 'name') || (value as { name: string }).name !== 'episode') return isMainScreen(value)
  const { episode, from, fromNowPlaying } = value as Record<string, unknown>
  return (
    hasStrings(episode, 'id', 'podcastId', 'title', 'enclosureUrl') &&
    !isPreviewPodcast((episode as { podcastId: string }).podcastId) &&
    isMainScreen(from) &&
    typeof fromNowPlaying === 'boolean'
  )
}

/** Previews and preview episodes are ephemeral: fall back to Search and hide Now Playing so preview data is never written to storage. */
function storableView(current: View, previewLoaded: boolean): View {
  const { screen } = current
  const isPreviewScreen =
    screen.name === 'preview' ||
    (screen.name === 'episode' && (screen.from.name === 'preview' || screen.preview !== undefined || isPreviewEpisode(screen.episode)))
  if (!isPreviewScreen && !previewLoaded) return current
  return {
    ...current,
    ...(isPreviewScreen ? { screen: { name: 'search' as const } } : {}),
    ...(previewLoaded ? { nowPlayingOpen: false } : {}),
  }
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
    libraryView: view.libraryView === 'inProgress' ? 'inProgress' : 'podcasts',
    podcastView: view.podcastView === 'recentlyAdded' ? 'recentlyAdded' : 'episodes',
  }
}

export type LoadState<T> = { status: 'loading' } | { status: 'failed' } | { status: 'loaded'; items: T[] }

/** The screen each tab opens. */
const tabScreens: Record<Tab, Screen> = {
  library: { name: 'library' },
  latest: { name: 'latest' },
  queue: { name: 'queue' },
  downloads: { name: 'downloads' },
  search: { name: 'search' },
}

function findPodcast(podcasts: LoadState<Podcast>, podcastId: string): Podcast | undefined {
  return podcasts.status === 'loaded' ? podcasts.items.find((p) => p.id === podcastId) : undefined
}

/** The screens that pulling down from the top refreshes: those a tab opens, but search, whose results are its own. */
const PULL_TO_REFRESH: ReadonlySet<Screen['name']> = new Set(['library', 'latest', 'queue', 'downloads'])

/** A screen a tab or another screen leads to; an episode's own screen is opened over one of these. */
type MainScreen =
  | { name: 'podcast'; podcastId: string; from?: 'library' | 'search' }
  | { name: 'preview'; podcast: DirectoryPodcast }
  | { name: 'latest' }
  | { name: 'library' }
  | { name: 'queue' }
  | { name: 'search' }
  | { name: 'downloads' }
  | { name: 'settings' }

/** What an episode's back button calls the screen it returns to; a podcast or preview goes by its title. The library lists episodes in progress. */
const BACK_LABELS: Record<Exclude<MainScreen['name'], 'podcast' | 'preview'>, string> = {
  latest: 'Latest episodes',
  library: 'In Progress',
  queue: 'Queue',
  search: 'Search',
  downloads: 'Downloads',
  settings: 'Settings',
}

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
      /** Present for a preview episode: carries its in-memory show notes and podcast title. */
      preview?: { showNotes: string | null; podcastTitle: string }
    }

export function SignedInApp({
  data: dataApi,
  player,
  device,
  downloads: downloadsService,
  onSignOut,
  sessionExpired = false,
  onSignIn,
  theme,
  onChooseTheme,
}: {
  data: DataApi
  player: Player
  device: Device
  downloads: DownloadsService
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
    device.playbackLog.record(restored ? SCREENS_RESTORED : 'screens not restored')
  }, [device.playbackLog, restored])
  const [screen, setScreen] = useState<Screen>(restored?.screen ?? tabScreens.latest)
  /** Now playing takes the place of the current screen; closing it goes back there. */
  const [nowPlayingOpen, setNowPlayingOpen] = useState(restored?.nowPlayingOpen ?? false)
  const [podcasts, setPodcasts] = useState<LoadState<Podcast>>({ status: 'loading' })
  const [categories, setCategories] = useState<LoadState<Category>>({ status: 'loading' })
  // Here rather than on the library, so a category opened stays open while the listener visits a podcast.
  // Favorites start open; the rest closed.
  const [openSections, setOpenSections] = useState<OpenSections>(() => new Set([FAVORITES_SECTION]))
  // Here too, so the library opens on the same view on coming back to it.
  const [libraryView, setLibraryView] = useState<LibraryView>(restored?.libraryView ?? 'podcasts')
  const [listening] = useState(() => createListeningStore(backend, device.storage))
  const online = useOnline(device)
  // Here rather than on the library, so an import carries on while the listener goes elsewhere.
  const opmlImport = useOpmlImport(backend)
  // Here rather than on Search, so navigating to a show or preview and coming back preserves results.
  const podcastSearch = usePodcastSearch(data)
  // In-memory metadata for preview episodes played or opened during this session (cleared on sign-out).
  const previewEpisodes = useRef(new Map<string, { episode: PreviewEpisode; podcastTitle: string; artworkUrl: string | null }>())
  const rememberPreviewEpisode = useCallback((episode: PreviewEpisode, context: PreviewEpisodeContext) => {
    previewEpisodes.current.set(episode.id, { episode, ...context })
  }, [])
  const saveListeningState = useCallback<SaveListeningState>(
    (episode, { positionSeconds, played }, changedAt) => {
      if (isPreviewPodcast(episode.podcastId)) return
      const change = played ? { positionSeconds, played } : { positionSeconds }
      listening.update(episode.id, episode.podcastId, change, changedAt)
      // Saved properly now, so the place kept meanwhile is behind it.
      forgetKeptPlace(device.storage)
    },
    [listening, device.storage],
  )
  const toPlayable = useCallback(
    (episode: Episode): PlayableEpisode => {
      if (isPreviewPodcast(episode.podcastId)) {
        const meta = previewEpisodes.current.get(episode.id)
        return {
          id: episode.id,
          podcastId: episode.podcastId,
          title: episode.title,
          enclosureUrl: episode.enclosureUrl,
          durationSeconds: episode.durationSeconds,
          podcastTitle: meta?.podcastTitle ?? null,
          artworkUrl: meta?.artworkUrl ?? null,
          preview: true,
        }
      }
      const podcast = findPodcast(podcasts, episode.podcastId)
      return {
        id: episode.id,
        podcastId: episode.podcastId,
        title: episode.title,
        enclosureUrl: episode.enclosureUrl,
        durationSeconds: episode.durationSeconds,
        podcastTitle: podcast?.title ?? null,
        artworkUrl: podcast?.artworkUrl ?? null,
        ...(episode.hasTranscript ? { hasTranscript: true } : {}),
      }
    },
    [podcasts],
  )
  const downloads = useDownloads(downloadsService)
  const playerState = usePlayer(player, {
    saveListeningState,
    takenFromQueue: ({ id, podcastId }, changedAt) => {
      if (isPreviewPodcast(podcastId)) return
      listening.update(id, podcastId, { queueOrder: null }, changedAt)
    },
    localCopyOf: downloads.localCopy,
    whenSaved: listening.whenSaved,
    whenQueueKnown: listening.whenQueueKnown,
    resumeFrom: (episodeId) => resumePosition(listening.get(episodeId)),
  })
  const loaded = playerState.episode
  // After `usePlayer`, which connects the player: disconnecting it empties what it was told.
  useEffect(() => tellUpcoming(player, listening, downloads, toPlayable), [player, listening, downloads, toPlayable])

  // The episode loaded when the app last closed is ready to play again, paused
  // where the listener left it, its file already loaded so it starts at once.
  const [lastEpisode] = useState(() => storedLastEpisode(device.storage))
  useEffect(() => {
    // If the app was closed while playing, where it had got to was never
    // saved: it is now, as the change made then that it was.
    const place = takeKeptPlace(device.storage)
    if (place) listening.update(place.episodeId, place.podcastId, { positionSeconds: place.positionSeconds }, place.at)
    if (lastEpisode) player.cue(lastEpisode, resumePosition(listening.get(lastEpisode.id)) ?? 0)
  }, [player, listening, lastEpisode, device.storage])
  useEffect(() => {
    if (loaded && !isPreviewEpisode(loaded)) writeJson(device.storage, LAST_EPISODE_KEY, loaded)
  }, [device.storage, loaded])
  useEffect(() => (player.keepsPlace ? undefined : keepPlace(player, device.storage)), [player, device.storage])

  // The queue is kept current for as long as the app is open, so the player
  // is told of an episode queued on another device in time to move on to it.
  useEffect(() => listening.watchQueue(), [listening])

  // Keep the loaded episode's state current wherever the listener is, so a
  // position saved on another device reaches it. Preview episodes are ephemeral
  // and never observed in the backend.
  const trackedLoaded = loaded && !isPreviewEpisode(loaded) ? loaded : null
  useEpisodeStates(listening, trackedLoaded?.podcastId ?? null)
  const loadedId = trackedLoaded?.id ?? null
  const loadedResumePosition = loadedId === null ? null : resumePosition(listening.get(loadedId))
  useEffect(() => {
    if (loadedId !== null && loadedResumePosition !== null) player.adoptSavedPosition(loadedId, loadedResumePosition)
  }, [player, loadedId, loadedResumePosition])

  // Changes made offline, in this launch or an earlier one, go to the backend
  // as soon as it may be reachable.
  useEffect(() => {
    listening.sendUnsynced()
    return device.watchConnectivity(() => {
      if (device.isOnline()) listening.sendUnsynced()
    })
  }, [listening, device])

  // A deploy since the app opened doesn't reach it until it reloads, so say when one has.
  const [newVersion, setNewVersion] = useState(false)
  useEffect(() => device.watchForNewVersion(() => setNewVersion(true)), [device])

  // Live updates can be missed while the app is in the background (iOS
  // suspends it), so catch up on what other devices saved when it comes back.
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') listening.refresh()
    }
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => document.removeEventListener('visibilitychange', refreshIfVisible)
  }, [listening])

  useEffect(
    () =>
      data.observePodcasts({
        next: (items) => setPodcasts({ status: 'loaded', items }),
        error: () => setPodcasts({ status: 'failed' }),
      }),
    [data],
  )

  useEffect(
    () =>
      data.observeCategories({
        next: (items) => setCategories({ status: 'loaded', items }),
        error: () => setCategories({ status: 'failed' }),
      }),
    [data],
  )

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
    if (player.getState().episode?.podcastId === podcastId) stopPlayer()
    player.forgetPodcast(podcastId)
    await data.unsubscribe(podcastId)
    listening.forgetPodcast(podcastId)
    void downloads.removePodcast(podcastId)
    podcastSearch.forgetSubscribedPodcast(podcastId)
    setScreen({ name: 'library' })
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
    forgetKeptPlace(device.storage)
  }

  /** What the open podcast's episodes are searched for. Here, so it is still there on coming back from one of its episodes. */
  const [episodeSearch, setEpisodeSearch] = useState('')
  /** Which of the open podcast's tabs shows. Here for the same reason. */
  const [podcastView, setPodcastView] = useState<PodcastView>(restored?.podcastView ?? 'episodes')

  // Kept only while the app is hidden: one closed in plain sight was closed by
  // the listener, and opens on Latest.
  const view = useRef<View>({ screen, nowPlayingOpen, libraryView, podcastView })
  useEffect(() => {
    view.current = { screen, nowPlayingOpen, libraryView, podcastView }
  }, [screen, nowPlayingOpen, libraryView, podcastView])
  useEffect(() => {
    const keepWhileHidden = () => {
      if (document.visibilityState === 'hidden') {
        const currentLoaded = player.getState().episode
        writeJson(device.storage, VIEW_KEY, storableView(view.current, currentLoaded !== null && isPreviewEpisode(currentLoaded)))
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

  const podcastById = (podcastId: string) => findPodcast(podcasts, podcastId)

  /**
   * Catches up on everything: what other devices saved, and the library and
   * episodes as the backend has them, then asks for every podcast's feed to be
   * fetched now rather than at the next hourly refresh. New episodes arrive
   * as each refresh finds them. Throws if any podcast couldn't be asked, or
   * at once when offline, leaving what is shown as it is.
   */
  async function refreshAll() {
    if (!device.isOnline()) throw new Error('Offline')
    listening.refresh()
    setRefreshed({ of: backend, data: { ...backend } })
    const podcastIds = podcasts.status === 'loaded' ? podcasts.items.map((podcast) => podcast.id) : []
    const asked = await Promise.allSettled(podcastIds.map((podcastId) => backend.refreshPodcast(podcastId)))
    if (asked.some((result) => result.status === 'rejected')) throw new Error('Some podcasts could not be refreshed')
  }

  /** Plays the episode now; if it was queued, it leaves the queue. Preview episodes always stream ephemerally from 0. */
  function playEpisode(episode: Episode) {
    if (isPreviewPodcast(episode.podcastId)) {
      player.play(toPlayable(episode), 0)
      return
    }
    player.play(toPlayable(episode), resumePosition(listening.get(episode.id)) ?? 0)
    listening.dequeue(episode.id)
  }

  /** Plays a preview episode ephemerally and remembers its in-memory metadata for Now Playing. */
  function playPreviewEpisode(episode: PreviewEpisode, context: PreviewEpisodeContext) {
    rememberPreviewEpisode(episode, context)
    playEpisode(episode)
  }

  /** Seeks the notes' episode, preserving pause if loaded, or starts it at that point. One that failed is tried again from there. */
  function seekEpisode(episode: Episode, seconds: number) {
    const current = player.getState()
    if (current.episode && current.episode.id === episode.id) {
      player.seekTo(seconds)
      if (current.failed) player.resume()
    } else player.play(toPlayable(episode), seconds)
    if (!isPreviewPodcast(episode.podcastId)) listening.dequeue(episode.id)
  }

  const unavailable = (episodeId: string) => !online && downloads.get(episodeId).status !== 'downloaded'

  const episodeActions: EpisodeActions = {
    onPlay: playEpisode,
    onPause: player.pause,
    isPlaying: (episodeId) => playerState.episode !== null && playerState.playing && playerState.episode.id === episodeId,
    onOpen: (episode) => openEpisode(episode),
    onQueue: (episode, where) => listening.enqueue(episode, where),
    onMarkPlayed: (episode, played) =>
      listening.update(episode.id, episode.podcastId, played ? { played } : { played, positionSeconds: 0 }),
    onDownload: downloads.download,
    downloadOf: downloads.get,
    unavailable,
  }

  /** Opens the episode's own screen, with its show notes, over the current one. */
  function openEpisode(episode: Episode, fromNowPlaying = false) {
    setScreen({ name: 'episode', episode, from: screen.name === 'episode' ? screen.from : screen, fromNowPlaying })
    setNowPlayingOpen(false)
  }

  /** Opens a preview episode's show notes over the preview screen or now playing. */
  function openPreviewEpisode(episode: PreviewEpisode, context: PreviewEpisodeContext, fromNowPlaying = false) {
    rememberPreviewEpisode(episode, context)
    const { showNotes, ...rest } = episode
    setScreen({
      name: 'episode',
      episode: rest,
      from: screen.name === 'episode' ? screen.from : screen,
      fromNowPlaying,
      preview: { showNotes, podcastTitle: context.podcastTitle },
    })
    setNowPlayingOpen(false)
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
  const under = screen.name === 'episode' ? screen.from : screen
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

  const showingNowPlaying = nowPlayingOpen && playerState.episode !== null

  let content
  if (nowPlayingOpen && playerState.episode) {
    const { id, podcastId, title, durationSeconds, enclosureUrl, hasTranscript } = playerState.episode
    const previewEpisode = isPreviewEpisode(playerState.episode)
    const previewMeta = previewEpisode ? previewEpisodes.current.get(id) : undefined
    content = (
      <NowPlayingScreen
        data={data}
        state={playerState}
        player={player}
        online={online}
        onClose={() => setNowPlayingOpen(false)}
        // The player doesn't keep when an episode came out, so its screen goes without the date.
        onOpenShowNotes={() =>
          previewEpisode
            ? openPreviewEpisode(
                previewMeta?.episode ?? {
                  id,
                  podcastId,
                  guid: id,
                  title,
                  publishedAt: null,
                  durationSeconds,
                  enclosureUrl,
                  showNotes: null,
                },
                {
                  podcastTitle: previewMeta?.podcastTitle ?? playerState.episode.podcastTitle ?? '',
                  artworkUrl: previewMeta?.artworkUrl ?? playerState.episode.artworkUrl,
                },
                true,
              )
            : openEpisode({ id, podcastId, title, durationSeconds, enclosureUrl, hasTranscript, publishedAt: null }, true)
        }
        onOpenQueue={openQueue}
        preview={previewEpisode ? { showNotes: previewMeta?.episode.showNotes ?? null } : undefined}
      />
    )
  } else if (screen.name === 'queue') {
    content = (
      <QueueScreen
        queue={listening.queue()}
        status={listening.queueStatus()}
        podcastTitleOf={(podcastId) => podcastById(podcastId)?.title}
        onPlay={playEpisode}
        onOpen={openEpisode}
        onMove={(episodeId, index) => listening.moveInQueue(episodeId, index)}
        onRemove={(episodeId) => listening.dequeue(episodeId)}
        downloaded={(episodeId) => downloads.get(episodeId).status === 'downloaded'}
        unavailable={unavailable}
      />
    )
  } else if (screen.name === 'episode') {
    const { episode, from, fromNowPlaying, preview } = screen
    content = (
      <EpisodeScreen
        key={episode.id}
        data={data}
        episode={episode}
        podcastTitle={preview?.podcastTitle ?? podcastById(episode.podcastId)?.title}
        listening={listening}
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
          setScreen(from)
          if (fromNowPlaying) setNowPlayingOpen(true)
        }}
        onPlay={playEpisode}
        onSeek={seekEpisode}
        download={preview ? undefined : downloads.get(episode.id)}
        onDownload={preview ? undefined : downloads.download}
        unavailable={unavailable(episode.id)}
        preview={preview ? { showNotes: preview.showNotes } : undefined}
      />
    )
  } else if (screen.name === 'latest') {
    content = (
      <LatestScreen
        data={data}
        listening={listening}
        podcastOf={podcastById}
        {...episodeActions}
      />
    )
  } else if (screen.name === 'downloads') {
    content = (
      <DownloadsScreen
        downloads={downloads.list()}
        podcastTitleOf={(podcastId) => podcastById(podcastId)?.title}
        onPlay={playEpisode}
        onOpen={openEpisode}
        onDownload={downloads.download}
        onRemove={removeDownload}
      />
    )
  } else if (screen.name === 'settings') {
    content = <SettingsScreen theme={theme} onChooseTheme={onChooseTheme} playbackLog={device.playbackLog} />
  } else if (screen.name === 'search') {
    content = (
      <SearchScreen
        data={data}
        podcasts={podcasts}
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
        onBack={() => setScreen({ name: 'search' })}
        onSubscribed={handleSubscribedFromPreview}
        onOpenEpisode={openPreviewEpisode}
        onPlayEpisode={playPreviewEpisode}
        onPause={player.pause}
        isPlaying={episodeActions.isPlaying}
      />
    )
  } else if (screen.name === 'podcast') {
    content = (
      <PodcastScreen
        data={data}
        podcastId={screen.podcastId}
        podcast={podcastById(screen.podcastId)}
        categories={categories.status === 'loaded' ? categories.items : undefined}
        listening={listening}
        view={podcastView}
        onSelectView={setPodcastView}
        searchTerm={episodeSearch}
        onSearchTermChange={setEpisodeSearch}
        backLabel={screen.from === 'search' ? 'Search' : 'Library'}
        onBack={() => setScreen(screen.from === 'search' ? { name: 'search' } : { name: 'library' })}
        onUnsubscribe={() => unsubscribe(screen.podcastId)}
        {...episodeActions}
      />
    )
  } else {
    content = (
      <LibraryScreen
        view={libraryView}
        onSelectView={setLibraryView}
        podcasts={podcasts}
        categories={categories}
        openSections={openSections}
        onToggleSection={toggleSection}
        data={data}
        listening={listening}
        episodeActions={episodeActions}
        onOpenPodcast={openPodcast}
        onSignOut={onSignOut}
        opmlImport={opmlImport.state}
        onImportOpml={(file) => void opmlImport.importFile(file)}
      />
    )
  }

  return (
    <div className={showingNowPlaying ? undefined : playerState.episode ? 'with-tab-bar with-mini-player' : 'with-tab-bar'}>
      <PullToRefresh enabled={!showingNowPlaying && PULL_TO_REFRESH.has(screen.name)} onRefresh={refreshAll}>
        {!online && (
          <p className="connection-notice" role="status">
            You’re offline. Downloaded episodes still play, and what you play syncs when you’re back online.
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
        {content}
      </PullToRefresh>
      {/* At the top and foot of every screen but now playing, which has the full controls and a way out of its own. */}
      {!showingNowPlaying && (
        <SettingsPill current={screen.name === 'settings'} onOpen={() => setScreen({ name: 'settings' })} />
      )}
      {!showingNowPlaying && (
        <div className="bottom-bars">
          {newVersion && <UpdateBanner onRefresh={device.reload} />}
          {playerState.episode && <MiniPlayer state={playerState} player={player} onOpen={() => setNowPlayingOpen(true)} />}
          <TabBar current={tab} onSelect={(name) => setScreen(tabScreens[name])} />
        </div>
      )}
    </div>
  )
}
