import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { download } from './test/nativePlayback'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { first, second, third, show, owner } from './test/shows'
import { chooseAction, episodeRow, miniPlayer, openExampleShow, openLibrary, plays, setIphoneVisibility, signOutFromSettings } from './test/ui'

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

async function launch(data = fakeDataApi()) {
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const open = (bridge: FakeNativeBridge) =>
    render(<App services={fakeIphoneServices({ auth, device, data, native: bridge })} />)
  const app = open(native)
  const user = userEvent.setup()
  return {
    user,
    native,
    device,
    auth,
    data,
    async replacePage() {
      native.endPage()
      app.unmount()
      await setIphoneVisibility({ native }, 'visible')
      open(native)
    },
    async relaunch() {
      await setIphoneVisibility({ native }, 'hidden')
      const next = native.endApp()
      app.unmount()
      await setIphoneVisibility({ native: next }, 'visible')
      open(next)
      return next
    },
  }
}

const booksTab = () => screen.getByRole('tab', { name: 'Audiobooks' })

it('opens on Latest and restores the separate audiobook shelf without podcast controls', async () => {
  const { user, relaunch } = await launch()
  await screen.findByRole('heading', { name: 'Latest episodes' })
  expect(within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('button')).toHaveLength(5)
  await openLibrary(user)
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Podcasts', 'Audiobooks', 'In Progress'])
  await user.click(booksTab())
  expect(screen.queryByRole('button', { name: 'Add podcast' })).toBeNull()
  await relaunch()
  expect(await screen.findByRole('tab', { name: 'Audiobooks', selected: true })).toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  expect(screen.getByRole('button', { name: 'Add podcast' })).toBeInTheDocument()
})

const button = (name: string | RegExp) => screen.findByRole('button', { name })
const book = {
  id: 'one',
  title: 'Windward',
  author: 'Alex Lake',
  duration: 3660,
  format: 'M4B',
  supported: true,
  edition: 'Read by Robin Green · 2025',
  cover: 'data:image/jpeg;base64,AA==',
}

it('connects in Settings, shows every page on the shelf and reopens the selected library', async () => {
  const { user, native, relaunch } = await launch()
  native.books.pages = [[book], [{ ...book, id: 'two', title: 'Leeward', cover: undefined }]]
  await user.click(await button('Settings'))
  await user.click(await button('Connect Audiobookshelf'))
  await screen.findByText('Fiction')
  await openLibrary(user)
  await user.click(booksTab())
  expect(await button(/Windward/)).toHaveTextContent('Alex Lake')
  expect(await button(/Windward/)).toHaveTextContent('1 hr 1 min')
  expect(await screen.findByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  expect(await button(/Leeward/)).toHaveTextContent('Leeward')
  await relaunch()
  expect(await button(/Windward/)).toBeInTheDocument()
  expect(await button(/Leeward/)).toBeInTheDocument()
})

it('opens recording details from a readable placeholder and flags unsupported editions', async () => {
  const { user, native } = await launch()
  native.books.pages = [[{ ...book, cover: undefined, supported: false, format: '2 files' }]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  const card = await button(/Windward/)
  expect(within(card).queryByRole('img')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
  await user.click(card)
  const details = within(await screen.findByRole('dialog', { name: 'Windward' }))
  expect(details.getByText(book.edition)).toBeInTheDocument()
  expect(details.getByText('Recording one')).toBeInTheDocument()
  expect(details.getByText(/Unsupported recording/)).toHaveTextContent('2 files')
  await user.click(details.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('distinguishes empty, unreachable and expired while keeping a complete cached shelf during outages', async () => {
  const { user, native, relaunch } = await launch()
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await screen.findByText(/No audiobooks/)
  native.books.pages = [[book], [{ ...book, id: 'two', title: 'Current' }]]
  await user.click(await button('Refresh books'))
  await button(/Current/)
  native.books.problem = 'unreachable'
  await user.click(await button('Refresh books'))
  await screen.findByText(/unreachable/)
  await relaunch()
  await screen.findByText(/unreachable/)
  expect(await screen.findByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  await button(/Current/)
  native.books.problem = 'expired'
  await user.click(await button('Retry'))
  await screen.findByText(/expired/)
  native.books.problem = undefined
  native.books.pages = [[book]]
  await user.click(await button('Reconnect Audiobookshelf'))
  await button('Refresh books')
  expect(screen.queryByText('Current')).toBeNull()
})

it('disconnect wins over a late refresh and leaves TinCan signed in after restart', async () => {
  const { user, native, relaunch } = await launch()
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  let release!: () => void
  native.books.delay = new Promise<void>((resolve) => {
    release = resolve
  })
  await user.click(await button('Refresh books'))
  await user.click(await button('Settings'))
  await user.click(await button('Disconnect Audiobookshelf'))
  await act(async () => release())
  await openLibrary(user)
  await button('Connect Audiobookshelf')
  expect(screen.queryByText(book.title)).toBeNull()
  await relaunch()
  await button('Connect Audiobookshelf')
  expect(screen.queryByText(book.title)).toBeNull()
})

it('TinCan sign-out clears both the downloaded episode and the connected shelf after relaunch', async () => {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  const { user, native, relaunch } = await launch(data)
  await openExampleShow(user)
  await download({ user, native }, first.title, episodeRow(first.title))
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await button(/Windward/)
  await relaunch()
  expect(await button(/Windward/)).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  await openExampleShow(user)
  expect(within(episodeRow(first.title)).getByText('Downloaded')).toBeVisible()
  await signOutFromSettings(user)
  await user.type(await screen.findByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(await button('Sign in'))
  await openExampleShow(user)
  expect(within(episodeRow(first.title)).queryByText('Downloaded')).toBeNull()
  await openLibrary(user)
  await user.click(booksTab())
  await button('Connect Audiobookshelf')
  expect(screen.queryByText(book.title)).toBeNull()
})

it('keeps cached books visibly unavailable when the phone goes offline', async () => {
  const { user, native, device } = await launch()
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await act(async () => device.goOffline())
  expect(await button(/Windward/)).toBeInTheDocument()
  expect(await screen.findByText(/Only downloaded audiobooks can play offline/)).toBeInTheDocument()
  await button('Retry')
  await act(async () => device.goOnline())
  await button('Refresh books')
})

async function openBook() {
  const app = await launch()
  const { native, user } = app
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button(/Windward/))
  return app
}

it('recovers a locked rewind on the cached shelf and resumes directly after an offline restart', async () => {
  const { user, native, device, data, auth, relaunch } = await openBook()
  await user.click(await button('Play'))
  await user.click(await button('Close now playing'))
  await setIphoneVisibility({ native }, 'hidden')
  await act(async () => {
    native.audio.playTo(2500, 3660)
    native.audio.scrubTo(915.25)
    native.audio.useControl('pause')
    device.goOffline()
    data.goOffline()
    auth.expireSession()
  })
  const next = await relaunch()
  await screen.findByText(/Only downloaded audiobooks can play offline/)
  const section = within(await screen.findByRole('region', { name: 'Continue listening' }))
  expect(section.getByRole('button', { name: /Windward/ })).toBeVisible()
  expect(section.getByText('25% · 46 min left')).toBeVisible()
  expect(screen.getAllByRole('button', { name: /Windward/ })).toHaveLength(1)
  await user.click(section.getByRole('button', { name: 'Resume' }))
  expect(next.audio.loaded).toMatchObject({ status: 'waiting', position: 915.25 })
})

it('keeps two editions in In Progress with an episode, and only the newest under Continue listening', async () => {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [episodeId] = data.ingest(podcastId, [first])
  data.seedEpisodeState({ episodeId, podcastId, positionSeconds: 300, played: false })
  const { native, user } = await launch(data)
  native.books.pages = [[book, { ...book, id: 'two', title: 'Windward (abridged)', duration: 2400 }]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  expect(screen.queryByText('Continue listening')).toBeNull()
  await user.click(await button(/Windward(?! \(abridged\))/))
  const seek = async (value: number) =>
    fireEvent.change(await screen.findByRole('slider', { name: 'Seek' }), { target: { value } })
  await seek(1830)
  await user.click(await button('Close now playing'))
  await user.click(await button(/abridged/))
  await seek(600)
  await user.click(await button('Close now playing'))
  const recent = await screen.findByRole('region', { name: 'Continue listening' })
  expect(recent).toHaveTextContent('Windward (abridged)')
  expect(recent).toHaveTextContent('25% · 30 min left')
  expect(within(screen.getByRole('list', { name: 'Audiobooks' })).queryByText(/abridged/)).toBeNull()
  expect(await button(/Windward(?! \(abridged\))/)).toHaveTextContent('50% · 31 min left')
  await user.click(screen.getByRole('tab', { name: 'In Progress' }))
  const books = within(await screen.findByRole('list', { name: 'Audiobooks in progress' }))
  expect(books.getAllByRole('listitem')).toHaveLength(2)
  expect(books.getAllByRole('button', { name: /Windward/ })).toHaveLength(2)
  expect(books.getAllByRole('button', { name: 'Download' })).toHaveLength(2)
  expect(await screen.findByText(first.title)).toBeVisible()
  await user.click(books.getByRole('button', { name: /Windward(?! \(abridged\))/ }))
  expect(native.audio.loaded).toMatchObject({ position: 1830, status: 'paused' })
})

it('removes a naturally finished book from both lists and offers Replay after a restart', async () => {
  const { user, native, relaunch } = await openBook()
  await user.click(await button('Play'))
  await act(async () => native.audio.playToEnd())
  await user.click(await button('Close now playing'))
  await user.click(screen.getByRole('tab', { name: 'In Progress' }))
  expect(screen.queryByRole('list', { name: 'Audiobooks in progress' })).toBeNull()
  await user.click(booksTab())
  const next = await relaunch()
  await screen.findByText('Finished')
  expect(await button(/Windward/)).toHaveTextContent('Finished')
  expect(screen.queryByText('Continue listening')).toBeNull()
  await user.click(await button('Replay'))
  expect(next.audio.loaded).toMatchObject({ status: 'waiting', position: 0 })
  await user.click(await button('Close now playing'))
  expect(await screen.findByRole('region', { name: 'Continue listening' })).toHaveTextContent('0% · 1 hr 1 min left')
})

it('shows the saved place immediately on reconnect even while the load is in flight', async () => {
  const { user, native } = await openBook()
  await user.click(await button('Play'))
  await act(async () => native.audio.playTo(1830, 3660))
  await user.click(await button('Close now playing'))
  await user.click(await button('Disconnect Audiobookshelf'))
  expect(screen.queryByText('Continue listening')).toBeNull()
  await user.click(await button('Connect Audiobookshelf'))
  const section = within(await screen.findByRole('region', { name: 'Continue listening' }))
  native.audio.holdCommands()
  await user.click(section.getByRole('button', { name: /Windward/ }))
  expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('1830')
  await act(async () => native.audio.releaseCommands())
  expect(native.audio.loaded).toMatchObject({ status: 'paused', position: 1830 })
})

it('keeps an intentional lock-screen rewind to zero after completion and isolates another owner’s changes', async () => {
  const { user, native, relaunch } = await openBook()
  await user.click(await button('Play'))
  await user.click(await button('Close now playing'))
  await setIphoneVisibility({ native }, 'hidden')
  await act(async () => {
    native.audio.playToEnd()
    native.audio.scrubTo(0)
    native.changes.store({
      kind: 'book', owner: 'another-listener', bookId: book.id, position: 720, finished: false,
      at: Date.now() + 5000, episodeId: '', podcastId: '',
    })
  })
  const next = await relaunch()
  const section = await screen.findByRole('region', { name: 'Continue listening' })
  expect(section).toHaveTextContent('0% · 1 hr 1 min left')
  await user.click(within(section).getByRole('button', { name: 'Resume' }))
  expect(next.audio.loaded).toMatchObject({ position: 0, status: 'waiting' })
})

it('opens a book paused in Now Playing with its cover, author and recording details', async () => {
  const { user, native } = await openBook()
  expect(await screen.findByRole('heading', { level: 1, name: book.title })).toBeInTheDocument()
  expect(screen.getByText(book.author)).toBeInTheDocument()
  expect(await screen.findByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  expect(native.audio.loaded).toMatchObject({ book: { id: book.id }, status: 'paused', position: 0 })
  expect(screen.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '3660')
  expect(screen.queryByRole('button', { name: /Show notes|Queue/ })).toBeNull()
  await user.click(await button('Book details'))
  expect(within(screen.getByRole('dialog')).getByText(book.edition)).toBeInTheDocument()
})

it('seeks across a recording and preserves play intent when reopened from Library or the mini player', async () => {
  const { user, native } = await openBook()
  const seek = await screen.findByRole('slider', { name: 'Seek' })
  fireEvent.change(seek, { target: { value: 3500 } })
  expect(native.audio.loaded).toMatchObject({ position: 3500, status: 'paused' })
  await user.click(await button('Play'))
  await user.click(await button('Skip forward 30 seconds'))
  await user.click(await button('Skip back 15 seconds'))
  expect(native.audio.loaded).toMatchObject({ position: 3515, status: 'waiting' })
  await act(async () => native.audio.playTo(3520, 3670))
  await user.click(await button('Close now playing'))
  expect(booksTab()).toHaveAttribute('aria-selected', 'true')
  const mini = within(screen.getByRole('region', { name: 'Mini player' }))
  expect(mini.getByText(book.author)).toBeInTheDocument()
  expect(await mini.findByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  await user.click(within(screen.getByRole('region', { name: 'Continue listening' })).getByRole('button', { name: /Windward/ }))
  expect(await button('Pause')).toBeEnabled()
  expect(screen.getByRole('slider')).toHaveValue('3520')
  expect(screen.getByRole('slider')).toHaveAttribute('max', '3670')
  await user.click(await button('Close now playing'))
  await user.click(await button('Pause'))
  expect(native.audio.loaded?.status).toBe('paused')
  await user.click(await button('Play'))
  expect(native.audio.loaded?.status).toBe('waiting')
})

it('switches episode → book → episode with separate speeds, saved podcast position, effects and queue', async () => {
  const data = fakeDataApi()
  const [firstId] = data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second, third])
  const { user, native, device } = await launch(data)
  native.books.pages = [[book]]
  const audio = native.audio
  await openExampleShow(user)
  await download({ user, native }, first.title, episodeRow(first.title))
  await chooseAction(user, episodeRow(second.title), 'Add to queue')
  await chooseAction(user, episodeRow(third.title), 'Add to queue')
  const playFirst = () => user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  await playFirst()
  await act(async () => audio.playTo(128.5, 2700))
  await user.click(within(miniPlayer()).getByRole('button', { name: /Beginning/ }))
  await user.click(await button(/Change speed/))
  const speed = (value: number) => fireEvent.change(screen.getByLabelText('Playback speed'), { target: { value } })
  speed(1.8)
  await user.click(screen.getByRole('switch', { name: 'Smart Speed' }))
  await user.click(screen.getByRole('switch', { name: 'Voice Boost' }))
  await user.click(await button('Close now playing'))
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button(/Windward/))
  expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 128.5 })
  expect(audio).toMatchObject({ speed: 1, smartSpeed: false, voiceBoost: false })
  await user.click(await button(/Speed 1.00×/))
  expect(screen.queryByRole('switch')).toBeNull()
  speed(1.25)
  await user.click(await button('Play'))
  expect(audio.speed).toEqual(1.25)
  await act(async () => {
    audio.playTo(915.25, book.duration)
    device.goOffline()
    data.goOffline()
  })
  await user.click(await button('Close now playing'))
  expect(await screen.findByRole('region', { name: 'Continue listening' })).toHaveTextContent('25% · 46 min left')
  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  await openExampleShow(user)
  await playFirst()
  expect(audio).toMatchObject({ speed: 1.8, smartSpeed: true, voiceBoost: true, loaded: { position: 128.5 } })
  expect(audio.queue.map(({ episode }) => episode.title)).toEqual([second.title, third.title])
  await act(async () => audio.playToEnd())
  expect(miniPlayer()).toHaveTextContent(second.title)
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button(/Windward/))
  expect(await button(/Speed 1.25×/)).toBeEnabled()
  expect(audio.loaded).toMatchObject({ position: 915.25, status: 'paused' })
})

it('offers Retry on an unavailable book and reconnects an expired stream at the same place', async () => {
  const { user, native } = await openBook()
  await user.click(await button('Play'))
  await act(async () => native.audio.playTo(212.5, 3660))
  await act(async () => native.audio.failBook('unavailable'))
  expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/)
  await user.click(await button('Retry'))
  expect(native.audio.loaded).toMatchObject({ status: 'waiting', position: 212.5 })
  await act(async () => native.audio.failBook('expired'))
  expect(screen.getByRole('alert')).toHaveTextContent(/session expired/)
  await user.click(await button('Reconnect Audiobookshelf'))
  expect(native.audio.loaded).toMatchObject({ status: 'waiting', position: 212.5 })
  await act(async () => native.audio.failBook('unsupported'))
  expect(screen.getByRole('alert')).toHaveTextContent(/Unsupported recording/)
  expect(screen.queryByRole('button', { name: /Retry|Reconnect/ })).toBeNull()
})

it('disconnect and sign-out clear a playing book and its details', async () => {
  const { user, native } = await openBook()
  await user.click(await button('Play'))
  await user.click(await button('Close now playing'))
  await user.click(await button('Settings'))
  await user.click(await button('Disconnect Audiobookshelf'))
  expect(native.audio.loaded).toBeNull()
  expect(screen.queryByRole('region', { name: 'Mini player' })).toBeNull()
  expect(screen.queryByText(book.title)).toBeNull()
  await user.click(await button('Connect Audiobookshelf'))
  await openLibrary(user)
  await user.click(await button(/Windward/))
  await user.click(await button('Play'))
  await user.click(await button('Close now playing'))
  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  await signOutFromSettings(user)
  expect(await screen.findByLabelText('Email')).toBeInTheDocument()
  expect(native.audio.loaded).toBeNull()
})

it('holds queue order through chapter navigation, remote Next, failure, stale reports, switching and the end while locked', async () => {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second])
  const { user, native } = await launch(data)
  native.books.pages = [[book, { ...book, id: 'two', title: 'Leeward' }]]
  const { audio } = native
  await openExampleShow(user)
  await chooseAction(user, episodeRow(first.title), 'Add to queue')
  await chooseAction(user, episodeRow(second.title), 'Add to queue')
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button(/Windward/))
  await user.click(await button('Play'))
  act(() => audio.readChapters(chapters))
  expect(screen.getByRole('button', { name: 'Chapter 1 of 20. Show all chapters' })).toBeEnabled()
  await user.click(await button('Next chapter'))
  await user.click(await button('Previous chapter'))
  await user.click(await button('Skip forward 30 seconds'))
  expect(audio.loaded).toMatchObject({ position: 30, status: 'waiting' })
  expect(audio.queue.map(({ episode }) => episode.title)).toEqual([first.title, second.title])
  await act(async () => audio.useControl('next'))
  expect(audio.loaded?.book?.title).toBe(book.title)
  await act(async () => audio.failBook('unavailable'))
  await user.click(await button('Close now playing'))
  await user.click(await button(/Leeward/))
  await act(async () => audio.reportLate({ status: 'playing', position: 1200, chapters }))
  expect(screen.queryByRole('button', { name: /chapter/i })).toBeNull()
  expect(screen.getByRole('slider')).toHaveAttribute('max', '3660')
  expect(screen.getByText('0% · 1:01:00 left in book')).toBeInTheDocument()
  expect(screen.getByRole('slider')).toHaveValue('0')
  await user.click(await button('Play'))
  await setIphoneVisibility({ native }, 'hidden')
  await act(async () => {
    audio.playTo(3659, 3660)
    audio.playToEnd()
  })
  await setIphoneVisibility({ native }, 'visible')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Leeward')
  expect(await button('Replay')).toBeEnabled()
  expect(audio.queue.map(({ episode }) => episode.title)).toEqual([first.title, second.title])
  expect(native.changes.stored.filter((change) => change.kind !== 'book')).toEqual([])
  await user.click(await button('Replay'))
  expect(audio.loaded).toMatchObject({ status: 'waiting', position: 0 })
  expect(audio.queue.map(({ episode }) => episode.title)).toEqual([first.title, second.title])
})

it('targets the selected recording while commands are in flight and disconnect leaves podcasts playing', async () => {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  const { user, native } = await launch(data)
  const { audio } = native
  native.books.pages = [[book]]
  await openExampleShow(user)
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  await act(async () => audio.playTo(138, 2700))
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button('Disconnect Audiobookshelf'))
  expect(audio.loaded).toMatchObject({ status: 'playing', position: 138, episode: { title: first.title } })
  await user.click(await button('Connect Audiobookshelf'))
  audio.holdCommands()
  await user.click(await button(/Windward/))
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(book.title)
  await user.click(await button('Play'))
  await act(async () => audio.releaseCommands())
  expect(audio.loaded).toMatchObject({ status: 'waiting', position: 0, book: { id: book.id } })
})

it('rejoins native book playback after the page ends without cueing the last episode over it', async () => {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  const { user, native, replacePage } = await launch(data)
  native.books.pages = [[book]]
  await openExampleShow(user)
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button(/Windward/))
  await user.click(await button(/Change speed/))
  fireEvent.change(screen.getByLabelText('Playback speed'), { target: { value: 1.35 } })
  await user.click(await button('Play'))
  await setIphoneVisibility({ native }, 'hidden')
  await act(async () => {
    native.audio.playTo(3456, 3665)
    native.audio.useControl('skipBack')
  })
  await replacePage()
  await screen.findByRole('heading', { name: book.title, level: 1 })
  expect(await button('Pause')).toBeEnabled()
  expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('3441')
  expect(native.audio).toMatchObject({ speed: 1.35, smartSpeed: false, loaded: { book: { id: book.id } } })
})

const chapters = Array.from({ length: 20 }, (_, index) => ({
  start: index === 0 ? 0 : 10 + (index - 1) * 190,
  title: index === 1 ? 'Across the bay' : `Chapter ${index + 1}`,
}))

it('scrubs the ten-second opening and next chapter in recorded time, sending absolute seeks while paused', async () => {
  const { user, native } = await openBook()
  act(() => native.audio.readChapters(chapters))
  const seek = screen.getByRole('slider', { name: 'Seek' })
  expect(seek).toHaveAttribute('max', '10')
  await user.click(await button('Next chapter'))
  expect(seek).toHaveValue('0')
  expect(seek).toHaveAttribute('max', '190')
  fireEvent.change(seek, { target: { value: 173 } })
  expect(native.audio.loaded).toMatchObject({ position: 183, status: 'paused' })
  expect(screen.getByText('2:53')).toBeInTheDocument()
  expect(screen.getByText('0:17 left in chapter')).toBeInTheDocument()
  expect(screen.getByText('5% · 57:57 left in book')).toBeInTheDocument()
})

it('resumes a chapter scrub at the absolute saved place after restarting the app', async () => {
  const { user, native, relaunch } = await openBook()
  act(() => native.audio.readChapters(chapters))
  await user.click(await button('Next chapter'))
  fireEvent.change(screen.getByRole('slider', { name: 'Seek' }), { target: { value: 173.25 } })
  expect(native.changes.stored.at(-1)).toMatchObject({
    kind: 'book', bookId: book.id, position: 183.25, finished: false,
  })
  await user.click(await button('Close now playing'))

  const next = await relaunch()
  const recent = await screen.findByRole('region', { name: 'Continue listening' })
  expect(recent).toHaveTextContent('5% · 58 min left')
  await user.click(within(recent).getByRole('button', { name: 'Resume' }))
  expect(next.audio.loaded).toMatchObject({ book: { id: book.id }, position: 183.25, status: 'waiting' })
  act(() => next.audio.readChapters(chapters))
  expect(await button(/Across the bay/)).toBeEnabled()
  expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('173.25')
})

it('keeps chapter context in the mini player as playback and skips cross exact boundaries', async () => {
  const { user, native } = await openBook()
  act(() => native.audio.readChapters(chapters))
  await user.click(await button('Play'))
  await user.click(await button('Skip forward 30 seconds'))
  expect(await button(/Across the bay/)).toBeEnabled()
  await user.click(await button('Close now playing'))
  expect(miniPlayer()).toHaveTextContent('Across the bay')
  await act(async () => native.audio.playTo(200, 3660))
  expect(miniPlayer()).toHaveTextContent('Chapter 3')
  await user.click(within(miniPlayer()).getByRole('button', { name: /Windward/ }))
  await user.click(await button('Skip back 15 seconds'))
  expect(await button(/Across the bay/)).toBeEnabled()
  expect(native.audio.loaded).toMatchObject({ status: 'playing', position: 185 })
})

it('keeps audio before the first chapter reachable from its start and scrubs the full recording there', async () => {
  const { user, native } = await openBook()
  act(() => native.audio.readChapters(chapters.slice(1)))
  const seek = screen.getByRole('slider', { name: 'Seek' })
  expect(seek).toHaveAttribute('max', '3660')
  fireEvent.change(seek, { target: { value: 5 } })
  expect(native.audio.loaded?.position).toBe(5)
  await user.click(await button('Next chapter'))
  expect(native.audio.loaded?.position).toBe(10)
  await user.click(await button('Previous chapter'))
  expect(native.audio.loaded).toMatchObject({ position: 0, status: 'paused' })
  expect(seek).toHaveAttribute('max', '3660')
})

it('lists exact chapter lengths and jumps to the final chapter without changing playback at 2×', async () => {
  const { user, native } = await openBook()
  act(() => native.audio.readChapters(chapters))
  await user.click(await button(/Change speed/))
  fireEvent.change(screen.getByLabelText('Playback speed'), { target: { value: 2 } })
  await user.click(await button('Play'))
  await act(async () => native.audio.playTo(10, 3660))
  const list = () => user.click(screen.getByRole('button', { name: /Show all chapters/ }))
  await list()
  const dialog = within(screen.getByRole('dialog', { name: 'Chapters' }))
  expect(dialog.getAllByRole('listitem')).toHaveLength(20)
  expect(dialog.getByText('Start')).toBeVisible()
  expect(dialog.getByText('Length')).toBeVisible()
  const current = dialog.getByRole('button', { current: true })
  expect(current).toHaveFocus()
  expect(current).toHaveAccessibleName('Across the bay, starts at 0:10, 3:10 long')
  expect(within(current).getByText('0:10')).toBeVisible()
  expect(within(current).getByText('3:10')).toBeVisible()
  expect(dialog.getByRole('button', { name: 'Chapter 1, starts at 0:00, 0:10 long' })).toBeEnabled()
  await user.click(dialog.getByRole('button', { name: 'Close' }))
  expect(native.audio.loaded).toMatchObject({ position: 10, status: 'playing' })
  await list()
  await user.click(await button('Chapter 20, starts at 57:10, 3:50 long'))
  expect(native.audio.loaded).toMatchObject({ position: 3430, status: 'playing' })
  expect(await button('Next chapter')).toBeDisabled()
  const seek = screen.getByRole('slider', { name: 'Seek' })
  expect(seek).toHaveAttribute('max', '230')
  fireEvent.change(seek, { target: { value: 200 } })
  expect(native.audio.loaded?.position).toBe(3630)
  expect(screen.getByText('0:30 left in chapter')).toBeInTheDocument()
  expect(screen.getByText('99% · 0:30 left in book')).toBeInTheDocument()
  fireEvent.change(seek, { target: { value: 9999 } })
  expect(native.audio.loaded?.position).toBe(3660)
})

it('keeps exact whole-book percentages and fractional seeks without usable markers', async () => {
  const { native } = await openBook()
  act(() => native.audio.learnLength(100))
  const seek = screen.getByRole('slider', { name: 'Seek' })
  expect(screen.queryByRole('button', { name: /chapter/i })).toBeNull()
  fireEvent.change(seek, { target: { value: 29 } })
  expect(screen.getByText('29% · 1:11 left in book')).toBeInTheDocument()
  fireEvent.change(seek, { target: { value: 33.75 } })
  expect(native.audio.loaded).toMatchObject({ position: 33.75, status: 'paused' })
})

it('recovers only matching editions on a clean installation and keeps the winning place offline', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: book.id, position: 915.25, at: 200, finished: false })
  await data.saveBookState({ bookId: 'other-source', position: 3000, at: 400, finished: false })
  await data.saveBookState({ bookId: 'two', position: 3660, at: 300, finished: true })
  const { native, user, device, relaunch } = await launch(data)
  native.books.pages = [[book, { ...book, id: 'two', title: 'Leeward' }]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  expect(await screen.findByRole('region', { name: 'Continue listening' })).toHaveTextContent('25% · 46 min left')
  expect(await button(/Leeward/)).toHaveTextContent('Finished')
  await act(async () => {
    device.goOffline()
    data.goOffline()
  })
  const next = await relaunch()
  await user.click(await button('Resume'))
  expect(next.audio.loaded).toMatchObject({ book: { id: book.id }, position: 915.25, status: 'waiting' })
})

it('replays an outage across an offline restart, one change at a time, without sending another owner’s place', async () => {
  const { user, native, data, device, relaunch } = await openBook()
  await user.click(await button('Close now playing'))
  await act(async () => {
    data.goOffline()
    native.audio.scrubTo(1800)
  })
  await act(async () => {
    device.goOffline()
    native.audio.scrubTo(915.25)
    native.changes.store({
      kind: 'book', owner: 'another-listener', bookId: book.id, position: 1, finished: true,
      at: Date.now() + 5000, episodeId: '', podcastId: '',
    })
  })
  const next = await relaunch()
  await screen.findByText('25% · 46 min left')
  let release!: () => void
  const first = new Promise<void>((resolve) => { release = resolve })
  const save = data.saveBookState
  const writes = vi.spyOn(data, 'saveBookState').mockImplementationOnce(async (change) => {
    await first
    return save(change)
  })
  await act(async () => {
    data.goOnline()
    device.goOnline()
  })
  expect(writes.mock.calls.map(([change]) => change.position)).toEqual([1800])
  await act(async () => release())
  await waitFor(() => expect(writes.mock.calls.map(([change]) => change.position)).toEqual([1800, 915.25]))
  expect(await data.listBookStates()).toEqual([expect.objectContaining({ position: 915.25, finished: false })])
  expect(next.changes.stored.filter((c) => c.kind === 'book' && !c.synced)).toEqual([
    expect.objectContaining({ owner: 'another-listener' }),
  ])
  expect(data.stateWrites()).toEqual([])
})

it('adopts the newer remote finish even with the losing book paused, then syncs Replay from zero', async () => {
  const { user, native, data } = await openBook()
  await user.click(await button('Close now playing'))
  await act(async () => {
    data.goOffline()
    native.audio.scrubTo(915)
  })
  await screen.findByText('25% · 46 min left')
  data.goOnline()
  const at = Date.now() + 100
  await data.saveBookState({ bookId: book.id, position: book.duration, finished: true, at })
  await setIphoneVisibility({ native }, 'hidden')
  await setIphoneVisibility({ native }, 'visible')
  await screen.findByText('Finished')
  expect(screen.queryByText('Continue listening')).toBeNull()
  expect(native.audio.loaded).toMatchObject({ position: book.duration, bookFinished: true })
  await user.click(screen.getByRole('tab', { name: 'In Progress' }))
  expect(screen.queryByRole('list', { name: 'Audiobooks in progress' })).toBeNull()
  await user.click(booksTab())
  const clock = vi.spyOn(Date, 'now').mockReturnValue(at + 1000)
  try {
    await user.click(within(screen.getByRole('list', { name: 'Audiobooks' })).getByRole('button', { name: 'Replay' }))
    expect(native.audio.loaded).toMatchObject({ position: 0, status: 'waiting' })
    await waitFor(async () => expect(await data.listBookStates()).toEqual([
      { bookId: book.id, position: 0, finished: false, at: at + 1000 },
    ]))
  } finally {
    clock.mockRestore()
  }
})

it('keeps a rewind when an older refresh returns late while still recovering other books', async () => {
  const { user, native, data } = await openBook()
  await user.click(await button('Close now playing'))
  native.books.pages = [[book, { ...book, id: 'two', title: 'Leeward' }]]
  let release!: () => void
  const slow = new Promise<void>((resolve) => { release = resolve })
  const at = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(at)
  try {
    vi.spyOn(data, 'listBookStates').mockImplementationOnce(async () => {
      await slow
      return [
        { bookId: book.id, position: 3660, finished: true, at },
        { bookId: 'two', position: 3660, finished: true, at },
      ]
    })
    await user.click(await button('Refresh books'))
    await act(async () => native.audio.scrubTo(915.25))
    await screen.findByText('25% · 46 min left')
    await act(async () => release())
    expect(await button(/Leeward/)).toHaveTextContent('Finished')
    expect(native.audio.loaded).toMatchObject({ position: 915.25, bookFinished: false })
    expect(screen.getByRole('region', { name: 'Continue listening' })).toHaveTextContent('Windward')
  } finally {
    clock.mockRestore()
  }
})

it('recovers on foreground after AWS alone was unreachable, without interrupting active audio', async () => {
  const { user, native, data } = await openBook()
  await user.click(await button('Close now playing'))
  data.goOffline()
  await user.click(await button('Refresh books'))
  await setIphoneVisibility({ native }, 'hidden')
  data.goOnline()
  await data.saveBookState({ bookId: book.id, position: 915.25, at: 100, finished: false })
  await setIphoneVisibility({ native }, 'visible')
  await screen.findByText('25% · 46 min left')
  expect(native.audio.loaded).toMatchObject({ position: 915.25, status: 'paused' })
  await user.click(await button('Resume'))
  await setIphoneVisibility({ native }, 'hidden')
  await data.saveBookState({ bookId: book.id, position: 45, at: 200, finished: false })
  await setIphoneVisibility({ native }, 'visible')
  expect(native.audio.loaded).toMatchObject({ position: 915.25, status: 'waiting' })
})

it('falls back to the shelf after eviction of book playback without reviving the previous podcast', async () => {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  const { user, native, relaunch } = await launch(data)
  native.books.pages = [[book]]
  await openExampleShow(user)
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button(/Windward/))
  await user.click(await button('Play'))
  await act(async () => native.audio.playTo(150, book.duration))
  const next = await relaunch()
  expect(await screen.findByRole('tab', { name: 'Audiobooks', selected: true })).toBeVisible()
  expect(next.audio.loaded).toBeNull()
  expect(screen.queryByText(first.title)).toBeNull()
})

it('clears the private shelf on definitive session loss at startup but keeps the owner’s unsent place', async () => {
  const { user, native, auth, device, data, relaunch } = await openBook()
  await act(async () => {
    data.goOffline()
    device.goOffline()
    native.audio.scrubTo(915)
    auth.expireSession({ renewable: false })
  })
  act(() => device.goOnline())
  await relaunch()
  await user.click(await button('Sign in'))
  await user.type(await screen.findByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(await button('Sign in'))
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  expect(await screen.findByRole('region', { name: 'Continue listening' })).toHaveTextContent('25%')
})

it('ends book playback and withdraws the shelf as soon as an offline session is refused', async () => {
  const { user, auth, device, relaunch } = await openBook()
  await user.click(await button('Close now playing'))
  auth.expireSession({ renewable: false })
  act(() => device.goOffline())
  const next = await relaunch()
  await user.click(await button(/Windward/))
  await user.click(await button('Play'))
  expect(next.audio.loaded?.book?.id).toBe(book.id)
  await act(async () => device.goOnline())
  const notice = await screen.findByRole('status', { name: 'Session expired' })
  expect(next.audio.loaded).toBeNull()
  expect(screen.queryByText(book.title)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Connect Audiobookshelf' })).toBeNull()
  await user.click(within(notice).getByRole('button', { name: 'Sign in' }))
  await user.type(await screen.findByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(await button('Sign in'))
  await openLibrary(user)
  await user.click(booksTab())
  expect(await button('Connect Audiobookshelf')).toBeVisible()
})

it('offers Reconnect on the shelf when artwork renewal fails during a refresh, even if that refresh returns late', async () => {
  const { user, native } = await openBook()
  await user.click(await button('Close now playing'))
  let release!: () => void
  native.books.delay = new Promise<void>((resolve) => { release = resolve })
  await user.click(await button('Refresh books'))
  await act(async () => native.books.expire())
  expect(await button('Reconnect Audiobookshelf')).toBeEnabled()
  await act(async () => release())
  expect(await button('Reconnect Audiobookshelf')).toBeEnabled()
  expect(screen.getByRole('list', { name: 'Audiobooks' })).toHaveTextContent('Windward')
})

it('stops a surviving native book and discards unsent changes when a different listener signs in after expiry', async () => {
  const { native, device, auth, data, user, replacePage } = await openBook()
  await user.click(await button('Play'))
  await act(async () => {
    device.goOffline()
    native.audio.playTo(455, book.duration)
    await auth.signOut()
  })
  await replacePage()
  act(() => device.goOnline())
  await user.click(await button('Sign in'))
  const email = await screen.findByLabelText('Email')
  expect(native.audio.loaded).toBeNull()
  const other = { email: 'other@example.com', password: 'other-password' }
  vi.spyOn(auth, 'signIn').mockImplementationOnce(fakeAuth(other).signIn)
  await user.type(email, other.email)
  await user.type(screen.getByLabelText('Password'), other.password)
  await user.click(await button('Sign in'))
  await openLibrary(user)
  await user.click(booksTab())
  await button('Connect Audiobookshelf')
  expect(screen.queryByText(book.title)).toBeNull()
  expect(await data.listBookStates()).toEqual([])
  expect(native.changes.stored).not.toContainEqual(expect.objectContaining({ kind: 'book', position: 455 }))
})

it('keeps the same recording separate across a replacement login, late playback and reconnection', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const firstData = fakeDataApi()
  const secondData = fakeDataApi()
  const user = userEvent.setup()
  const open = async (account: typeof owner, data: ReturnType<typeof fakeDataApi>) => {
    const auth = fakeAuth(account, { device })
    await auth.signIn(account.email, account.password)
    const app = render(<App services={fakeIphoneServices({ auth, device, data, native })} />)
    await openLibrary(user)
    await user.click(booksTab())
    return () => { native.endPage(); app.unmount() }
  }
  native.books.pages = [[book]]
  const closeFirst = await open(owner, firstData)
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button(/Windward/))
  await user.click(await button('Play'))
  const oldSkip = native.audio.dispatchControl('skipForward')
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  const save = firstData.saveBookState
  const sent = vi.spyOn(firstData, 'saveBookState').mockImplementationOnce(async (change) => {
    await pending
    return save(change)
  })
  await act(async () => native.audio.scrubTo(915))
  await waitFor(() => expect(sent).toHaveBeenCalled())
  closeFirst()

  const closeSecond = await open({ email: 'second@example.com', password: 'test' }, secondData)
  expect(native.audio.loaded).toBeNull()
  expect(screen.queryByText(book.title)).toBeNull()
  expect(screen.queryByRole('img', { name: 'Windward cover' })).toBeNull()
  native.books.pages = [[{ ...book, cover: undefined }]]
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button(/Windward/))
  await act(async () => native.audio.scrubTo(1830))
  await act(async () => { oldSkip(); release() })
  expect(native.audio.loaded?.position).toBe(1830)
  await waitFor(async () => expect(await secondData.listBookStates()).toMatchObject([{ position: 1830 }]))
  expect(await firstData.listBookStates()).toMatchObject([{ position: 915 }])
  closeSecond()

  await open(owner, firstData)
  await user.click(await button('Connect Audiobookshelf'))
  expect(await screen.findByRole('region', { name: 'Continue listening' })).toHaveTextContent('25%')
  expect(await secondData.listBookStates()).toMatchObject([{ position: 1830 }])
  expect(firstData.stateWrites()).toEqual([])
  expect(secondData.stateWrites()).toEqual([])
})

it('withholds shelf access while the keychain is unreadable and restores it for the same listener', async () => {
  const { user, native, relaunch } = await openBook()
  native.tokens.unreadable = true
  const next = await relaunch()
  await openLibrary(user)
  await user.click(booksTab())
  expect(screen.queryByText(book.title)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Connect Audiobookshelf' })).toBeNull()
  next.tokens.unreadable = false
  await setIphoneVisibility({ native: next }, 'hidden')
  await setIphoneVisibility({ native: next }, 'visible')
  expect(await button(/Windward/)).toBeVisible()
})

it('downloads a book, plays it from Downloads after an offline restart and removes just the copy', async () => {
  const { user, native, device, data, relaunch } = await launch()
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button('Download'))
  expect(await button('Cancel download')).toBeEnabled()
  await act(async () => native.books.report({ book, current: true, status: 'downloading', bytes: 500_000, total: 1_000_000 }))
  await screen.findByText('50%')
  await setIphoneVisibility({ native }, 'hidden')
  native.books.report({ book, current: true, status: 'downloaded', bytes: 1_000_000 })
  await setIphoneVisibility({ native }, 'visible')
  await screen.findByText('Downloaded')
  await act(async () => {
    device.goOffline()
    data.goOffline()
  })
  await relaunch()
  await screen.findByText('Downloaded')
  await user.click(await button('Downloads'))
  await screen.findByText('1.0 MB used on this device')
  const list = within(await screen.findByRole('list', { name: 'Audiobook downloads' }))
  await user.click(list.getByRole('button', { name: book.title }))
  await button('Pause')
  await user.click(await button('Close now playing'))
  await user.click(await button('Delete download'))
  await screen.findByText('Nothing is downloaded to this device.')
  expect(screen.queryByRole('region', { name: 'Mini player' })).toBeNull()
  await openLibrary(user)
  await button('Download')
})

it('cancels, retries and dismisses audiobook downloads without touching a podcast', async () => {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
  const { user, native } = await launch(data)
  await openExampleShow(user)
  await download({ user, native }, first.title, episodeRow(first.title), 2_000_000)
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await user.click(await button('Download'))
  await user.click(await button('Cancel download'))
  await user.click(await button('Download'))
  await act(async () => native.books.report({ book, current: true, status: 'failed', reason: 'noSpace' }))
  await screen.findByText(/Not enough space.*audiobook/)
  await user.click(await button('Try again'))
  await act(async () => native.books.report({ book, current: true, status: 'interrupted', bytes: 0, total: 1_000_000 }))
  await user.click(await button('Resume download'))
  await act(async () => native.books.report({ book, current: true, status: 'downloaded', bytes: 1_000_000 }))
  await user.click(await button('Downloads'))
  await screen.findByText('3.0 MB used on this device')
  await act(async () => native.books.report({ book, current: true, status: 'lost' }))
  await user.click(await button('Dismiss'))
  await screen.findByText('2.0 MB used on this device')
  expect(await button(first.title)).toBeVisible()
})

it('starts a download in Book details and forgets the file on disconnect', async () => {
  const { user, native } = await openBook()
  await user.click(await button('Book details'))
  await user.click(await button('Download'))
  await act(async () => native.books.report({ book, current: true, status: 'downloaded', bytes: 1_000_000 }))
  await screen.findByText('Downloaded')
  await user.click(await button('Close'))
  await user.click(await button('Close now playing'))
  await user.click(await button('Disconnect Audiobookshelf'))
  await button('Connect Audiobookshelf')
  await user.click(await button('Downloads'))
  await screen.findByText('Nothing is downloaded to this device.')
  await openLibrary(user)
  await user.click(await button('Connect Audiobookshelf'))
  await button('Download')
})
