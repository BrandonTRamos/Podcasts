import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { OpenCover } from './openCover'
import { useDownloads } from './downloads'
import { DownloadsScreen } from './DownloadsScreen'
import type { EpisodeActions } from './EpisodeRow'
import { formatClock } from './format'
import { GlassRim } from './GlassRimEffect'
import { SequenceConfirmation } from './SequenceConfirmation'
import { forgetEpisodeOrder, type OrderedEpisode } from './episodeOrder'
import { EpisodeScreen } from './EpisodeScreen'
import { type LatestFilter, LatestScreen } from './LatestScreen'
import type { Book } from './books'
import type { BookFilter } from './Audiobooks'
import { useBooks } from './useBooks'
import { FAVORITES_SECTION, LibraryScreen, type LibraryView, type OpenSections } from './LibraryScreen'
import { createListeningStore, resumePosition } from './listening'
import { useList } from './lists'
import { forgetLastEpisode, storedLastEpisode, useLastEpisode } from './lastEpisode'
import { MiniPlayer, NowPlayingScreen } from './NowPlaying'
import { useOnline } from './online'
import { useOpmlImport } from './opmlImport'
import { usePlayer } from './player'
import { usePreparedEpisodes } from './preparedEpisodes'
import { PodcastScreen, type PodcastView } from './PodcastScreen'
import { usePodcastSearch } from './podcastSearch'
import { PreviewScreen } from './PreviewScreen'
import {
  previewFromPlayer,
  type PreviewEpisodeEntry,
  trackedEpisode,
  type PreviewEpisodeContext,
} from './previewSession'
import { PullToRefresh } from './PullToRefresh'
import { QueueScreen } from './QueueScreen'
import { BACK_LABELS, type EpisodePreview, PULL_TO_REFRESH, type Screen, screenUnder, storedView, tabOf, tabScreens, useKeptView } from './screens'
import { ScreenStage } from './ScreenStage'
import { SearchScreen } from './SearchScreen'
import { usePlaceInOrder, usePlayFromHere } from './sequentialPlayback'
import { withSessionMemory } from './sessionMemory'
import { type AccountSettings, SettingsGear, SettingsScreen } from './SettingsScreen'
import { type Tab, TabBar } from './TabBar'
import {
  isPreviewEpisode,
  isPreviewPodcast,
  PREVIEW_ID_PREFIX,
  type DataApi,
  type Device,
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
import { useCurrentListening } from './useCurrentListening'
import { useScreenChange } from './useScreenChange'

export function SignedInApp({
  books,
  data: dataApi,
  player,
  placeAudioOutput,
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
  placeAudioOutput: Services['placeAudioOutput']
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
  // In memory only: a launch starts afresh, and signing out forgets it.
  const [latestFilter, setLatestFilter] = useState<LatestFilter>('all')
  const [bookFilter, setBookFilter] = useState<BookFilter>('all')
  /** Now playing takes the place of the current screen; closing it goes back there. */
  const [nowPlayingOpen, setNowPlayingOpen] = useState<boolean | 'book'>(
    restored?.nowPlayingOpen && restored.bookLoaded ? 'book' : restored?.nowPlayingOpen ?? false,
  )
  // While suspended the live subscription may miss a replacement or clear.
  const [foreground, setForeground] = useState(0)
  const countForeground = useCallback(() => setForeground(count => count + 1), [])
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
  const { eligible, approval } = account?.adSkipping ?? {}
  const availability = usePreparedEpisodes(online && account?.username !== undefined ? data.preparedEpisodes : undefined, approval, data)
  const prepared = eligible ? availability : undefined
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
  const start = usePlayFromHere({ data, device, online, player, toPlayable })
  const { startFrom, orderFailed, replacement, playFromHere, cancelStart } = start

  const downloads = useDownloads(downloadsService)
  // An open episode may have fetched its notes and chapters before it was kept.
  const [kept, setKept] = useState<string>()
  const episodeData = useMemo(() => kept ? { ...data } : data, [data, kept])
  const [missingOrder, setMissingOrder] = useState<string>()
  const { state: playerState, position } = usePlayer(player, {
    orderMissing: setMissingOrder,
    subscriptionEnded(id) {
      setMissingOrder(previous => previous === id ? undefined : previous)
      start.subscriptionEnded(id)
      if (storedLastEpisode(device.storage)?.podcastId === id) forgetLastEpisode(device.storage)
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
  const lastFetchedAt = showId && podcastById(showId)?.lastFetchedAt
  const { sequence, unavailablePlace, lostPlace, retryOrder } = usePlaceInOrder({
    data, device, online, player, toPlayable, toPlayableFor, podcastById, showId, lastFetchedAt,
    starting: startFrom !== null,
    missingOrder: playerState.episode || playerState.book ? undefined : missingOrder,
    setMissingOrder,
  })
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

  const trackedLoaded = trackedEpisode(playerState.episode)
  useLastEpisode({ player, listening, storage: device.storage, trackedLoaded, book: playerState.book, bookLoaded: restored?.bookLoaded })

  useCurrentListening({ listening, player, device, trackedLoaded, onForeground: countForeground })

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
    start.cancelStartOf(podcastId)
    if (player.getState().episode?.podcastId === podcastId) stopPlayer()
    player.forgetPodcast(podcastId)
    forgetEpisodeOrder(device.storage, podcastId)
    await data.unsubscribe(podcastId)
    listening.forgetPodcast(podcastId)
    void downloads.removePodcast(podcastId)
    podcastSearch.forgetSubscribedPodcast(podcastId)
    setScreen({ name: 'library' })
  }

  function loadBook(book: Book, play: boolean) {
    cancelStart()
    player.openBook(book, { play, place: shelf.places.get(book.id) })
  }

  function openBook(book: Book, play = false) {
    loadBook(book, play)
    setNowPlayingOpen('book')
  }

  /** Plays it from its place, leaving the listener on the list. */
  function playBook(book: Book) {
    loadBook(book, true)
    // Now Playing may still be waiting for the book that was open when iOS ended the app.
    setNowPlayingOpen(false)
  }

  /** Deletes the episode's download, first stopping it if it is playing, as it may be playing the copy. */
  function removeDownload(episodeId: string) {
    if (player.getState().episode?.id === episodeId) stopPlayer()
    void downloads.remove(episodeId)
  }

  /** Stops and unloads the player, and forgets the episode, so the next launch doesn't have it ready either. */
  function stopPlayer() {
    player.stop()
    forgetLastEpisode(device.storage)
  }

  /** What the open podcast's episodes are searched for. Here, so it is still there on coming back from one of its episodes. */
  const [episodeSearch, setEpisodeSearch] = useState('')
  /** Which of the open podcast's tabs shows. Here for the same reason. */
  const [podcastView, setPodcastView] = useState<PodcastView>(restored?.podcastView ?? 'episodes')

  // Only native audio can restore a book. Keep no book metadata in the screen snapshot.
  const showingNowPlaying = nowPlayingOpen === 'book'
    ? !!playerState.book
    : nowPlayingOpen && !!(playerState.episode || playerState.book)
  const showingSequenceError = showingNowPlaying && playerState.episode && playerState.failed && playerState.mode.kind === 'sequence'
  useKeptView({ screen, nowPlayingOpen: showingNowPlaying, libraryView, podcastView }, device.storage, player)
  const openPodcast = useCallback((podcastId: string, from: 'library' | 'search' = 'library') => {
    setEpisodeSearch('')
    setPodcastView('episodes')
    setScreen({ name: 'podcast', podcastId, from })
  }, [])

  const { subscribedByFeedUrl, markSubscribed } = podcastSearch
  const openCover = useCallback((podcastId: string, title: string, artworkUrl: string | null) => {
    const feedUrl = isPreviewPodcast(podcastId) ? podcastId.slice(PREVIEW_ID_PREFIX.length) : undefined
    const id = feedUrl ? subscribedByFeedUrl[feedUrl] : podcastId
    if (id && podcastById(id)) {
      return () => {
        setNowPlayingOpen(false)
        if (showId === id && window.scrollY !== 0) window.scrollTo(0, 0)
        openPodcast(id)
      }
    }
    // A loaded episode can outlive its subscription on another device.
    if (!feedUrl) return undefined
    return () => {
      setNowPlayingOpen(false)
      setScreen({ name: 'preview', podcast: { feedUrl, title, artworkUrl, author: null, podcastId: null } })
    }
  }, [openPodcast, podcastById, showId, subscribedByFeedUrl])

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
    account?.adSkipping?.refresh()
    listening.refresh()
    setRefreshed({ of: backend, data: { ...backend } })
    const podcastIds = podcasts.status === 'loaded' ? podcasts.items.map((podcast) => podcast.id) : []
    const asked = await Promise.allSettled(podcastIds.map((podcastId) => backend.refreshPodcast(podcastId)))
    if (asked.some((result) => result.status === 'rejected')) throw new Error('Some podcasts could not be refreshed')
  }

  const playEpisode = useCallback((episode: Episode, intent?: 'publisher') => {
    cancelStart()
    const preview = isPreviewPodcast(episode.podcastId)
    const start = preview || intent === 'publisher' ? 0 : resumePosition(listening.get(episode.id)) ?? 0
    player.play(toPlayable(episode), start, intent)
    if (!preview) listening.dequeue(episode.id)
  }, [listening, player, toPlayable, cancelStart])

  const playOriginal = useCallback((episode: Episode) => playEpisode(episode, 'publisher'), [playEpisode])
  const onPlayOriginal = online && eligible ? playOriginal : undefined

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
    cancelStart()
    const current = player.getState()
    if (current.episode && current.episode.id === episode.id) {
      player.seekTo(seconds)
      if (current.failed) player.resume()
      if (current.mode.kind !== 'ordinary') return
    } else player.play(toPlayable(episode), seconds, 'seek')
    if (!isPreviewPodcast(episode.podcastId)) listening.dequeue(episode.id)
  }, [listening, player, toPlayable, cancelStart])

  const under = screenUnder(screen)
  const underRef = useRef(under)
  useLayoutEffect(() => {
    underRef.current = under
  }, [under])
  const openEpisode = useCallback((episode: Episode, fromNowPlaying = false, preview?: EpisodePreview) => {
    setScreen({ name: 'episode', episode, from: underRef.current, fromNowPlaying, preview })
    setNowPlayingOpen(false)
  }, [])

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
    prepared,
    onPlay: playEpisode,
    onPlayOriginal,
    onPlayFromHere: playFromHere,
    player,
    onOpen: openEpisode,
    setAdded,
  }), [listening, podcastById, downloads, playingId, online, prepared, playEpisode, onPlayOriginal, playFromHere, player, openEpisode, setAdded])

  /** Opens a preview episode's show notes over the preview screen or now playing. */
  function openPreviewEpisode(episode: PreviewEpisode, context: PreviewEpisodeContext, fromNowPlaying = false) {
    rememberPreview(episode, context)
    const { showNotes, ...rest } = episode
    openEpisode(rest, fromNowPlaying, { showNotes, ...context })
  }

  /** Goes back to a screen under this one, where the listener left it. `setScreen` alone opens one at its top. */
  function goBackTo(screen: Screen) {
    goingBack()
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

  const { screenKey, transition, returning, leftAt, goingBack } = useScreenChange(screen, showingNowPlaying)
  const returningFromNowPlaying = transition === 'sheet-down'

  let content
  if (showingNowPlaying && (playerState.episode || playerState.book)) {
    const loadedEpisode = playerState.episode
    const preview = loadedEpisode && isPreviewEpisode(loadedEpisode) ? previewFromPlayer(loadedEpisode, previews) : undefined
    content = (
      <NowPlayingScreen
        shelf={shelf}
        placeAudioOutput={placeAudioOutput}
        theme={theme}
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
          start.cancelStartOf(screen.podcastId)
          player.clearSequence(screen.podcastId)
        }}
        onContinue={() => {
          if (!sequence) return
          cancelStart()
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
        bookActions={{
          playingId: playerState.book && playerState.playing ? playerState.book.id : null,
          onOpen: openBook,
          onPlay: playBook,
          onPause: player.pause,
        }}
        bookFilter={bookFilter}
        onSelectBookFilter={setBookFilter}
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

  const undoSkip = playerState.episode && account?.adSkipping?.eligible && account.adSkipping.enabled && playerState.undoSkip
  const shell = (
    <div
      className={
        showingNowPlaying
          ? 'app-shell'
          : playerState.episode || playerState.book
            ? 'app-shell with-tab-bar with-mini-player'
            : 'app-shell with-tab-bar'
      }
    >
      {undoSkip && (
        <div className="undo-skip" role="status">
          <button type="button" className="primary" onClick={() => player.undoSkip(undoSkip)}>Undo Skip</button>
        </div>
      )}
      {replacement && (
        <SequenceConfirmation
          title={`Start from ${replacement.episode.title}?`}
          detail={replacement.detail}
          onCancel={start.dismissReplacement}
          onConfirm={() => start.confirmReplacement(replacement.episode)}
        />
      )}
      <PullToRefresh enabled={!showingNowPlaying && PULL_TO_REFRESH.has(screen.name)} onRefresh={refreshAll}>
        <div className="notices">
          {lostPlace && !startFrom && (
            <section className="now-playing-card sequence-error" role="alert">
              <h2>Couldn’t load the episodes in order</h2>
              <p>Your place is saved at {formatClock(lostPlace.position)}.</p>
              <button type="button" className="primary" onClick={retryOrder}>Retry</button>
            </section>
          )}
          {startFrom && (orderFailed ? (
            <section className="now-playing-card sequence-error" role="alert">
              <h2>Couldn’t load the episodes in order</h2>
              <p>Your place hasn’t changed. Try again to start from {startFrom.episode.title}.</p>
              <button type="button" className="primary" autoFocus onClick={start.retryStart}>Retry</button>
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
        <ScreenStage key={screenKey} name={screenKey} returning={returning} leftAt={leftAt} transition={transition}>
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
          <TabBar current={tabOf(screen)} onSelect={openTab} />
        </div>
      )}
      {!showingNowPlaying && <GlassRim />}
    </div>
  )
  return <OpenCover.Provider value={openCover}>{shell}</OpenCover.Provider>
}
