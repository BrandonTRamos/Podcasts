import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download } from './test/nativePlayback'
import { miniPlayer, openActions, openLibrary, openPreview, openShowNotes, pull, saveOn, signOutFromSettings } from './test/ui'
import { first, owner, rome, second, show, third } from './test/shows'

// Where the listener is in a list. Every screen shares the page's one scroll,
// which jsdom has none of, so the page's offset is stood in for: it goes only
// as far as what shows has room for, and a screen still loading has little.

const saysLoading = () => /Loading/.test(document.querySelector('main')?.textContent ?? '')

let offset = 0
/** How far the page can scroll once its screen has loaded. */
let room = 0
/** The same while it loads. */
let loadingRoom = 0
/** Whether the screen is still loading. */
let isLoading = saysLoading

const page = {
  get offset() {
    offset = Math.min(offset, isLoading() ? loadingRoom : room)
    return offset
  },
  /** The listener scrolls. */
  scroll(to: number) {
    offset = to
    fireEvent.scroll(window)
  },
}

beforeEach(() => {
  offset = 0
  room = 10_000
  loadingRoom = 0
  isLoading = saysLoading
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => page.offset)
  vi.spyOn(window, 'scrollTo').mockImplementation(((_x: number, y: number) => {
    offset = y
  }) as typeof window.scrollTo)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const short = { title: 'A Short One', publishedAt: '2026-11-05T08:00:00.000Z', durationSeconds: 600 }

const chapters = [{ title: 'One', start: 0 }, { title: 'Two', start: 60 }]

/** A backend holding two shows, the first with three episodes: one started, two queued. */
function library() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [, secondId, thirdId] = data.ingest(podcastId, [{ ...first, id: 'first' }, { ...second, id: 'second', publishedChapters: chapters }, third])
  data.ingest(data.seedPodcast('https://feeds.example.com/other.xml', { title: 'Elsewhere' }), [short])
  const state = { podcastId, positionSeconds: 0, played: false }
  data.seedEpisodeState({ ...state, episodeId: secondId, positionSeconds: 600, queueOrder: 1 })
  data.seedEpisodeState({ ...state, episodeId: thirdId, queueOrder: 2 })
  data.listInDirectory(rome)
  data.publishPreview(rome.feedUrl, { ...rome, episodes: [{ title: 'Rome 1', publishedAt: null, durationSeconds: 60 }] })
  return data
}

/** Launches the app on Latest, with the second episode, listened to last, ready in the mini player. */
async function launch(data: FakeDataApi = library()) {
  const device = new FakeDevice()
  const podcastId = data.podcastIdFor('https://feeds.example.com/show.xml')
  device.library(owner).set('lastEpisode', JSON.stringify({ ...second, id: 'second', podcastId, podcastTitle: null, artworkUrl: null }))
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await list('Latest episodes')
  return { data, device, native, user }
}

type User = Awaited<ReturnType<typeof launch>>['user']

const list = (name: string) => screen.findByRole('list', { name })

/** The entry titled `title` in the list named `name`. */
async function rowIn(name: string, title: string) {
  return within(await list(name)).getByRole('heading', { name: title }).closest('li')!
}

const tapTab = (user: User, name: string) =>
  user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name }))

async function openInProgress(user: User) {
  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: 'In Progress' }))
}

const goBack = (user: User) => user.click(screen.getByRole('button', { name: /^Back to/ }))

describe('opening a screen and coming back', () => {
  it('opens show notes at their top, and comes back to the same place in Latest', async () => {
    const { user } = await launch()
    page.scroll(1832)

    await openShowNotes(user, await rowIn('Latest episodes', first.title))
    expect(page.offset).toBe(0)
    page.scroll(90)

    await goBack(user)
    await list('Latest episodes')
    expect(page.offset).toBe(1832)
  })

  it.each([
    ['In Progress', async (user: User) => {
      await openInProgress(user)
      return 'In progress'
    }, second.title],
    ['the Queue', async (user: User) => {
      await tapTab(user, 'Queue')
      return 'Queued episodes'
    }, third.title],
    ['a podcast’s page', async (user: User) => {
      await openLibrary(user)
      await user.click(within(await list('Podcasts')).getByRole('button', { name: /The Example Show/ }))
      return 'Episodes'
    }, first.title],
    ['a preview', async (user: User) => {
      await openPreview(user, rome.title)
      return 'Episodes'
    }, 'Rome 1'],
  ])('comes back to the same place in %s from show notes', async (_, open, title) => {
    const { user } = await launch()
    const name = await open(user)
    const row = await rowIn(name, title)
    page.scroll(700)

    await openShowNotes(user, row)
    expect(page.offset).toBe(0)

    await goBack(user)
    await list(name)
    expect(page.offset).toBe(700)
  })

  it('comes back to the same place in Downloads from show notes', async () => {
    const app = await launch()
    await download(app, first.title, await rowIn('Latest episodes', first.title))
    await tapTab(app.user, 'Downloads')
    const row = await rowIn('Downloaded episodes', first.title)
    page.scroll(700)

    await openShowNotes(app.user, row)
    expect(page.offset).toBe(0)

    await goBack(app.user)
    expect(page.offset).toBe(700)
  })

  it('keeps the place in each screen underneath: show notes, over a podcast, over the library', async () => {
    const { user } = await launch()
    await openLibrary(user)
    const podcasts = await list('Podcasts')
    page.scroll(300)
    await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
    const row = await rowIn('Episodes', first.title)
    expect(page.offset).toBe(0)
    page.scroll(700)
    await openShowNotes(user, row)

    await goBack(user)
    await list('Episodes')
    expect(page.offset).toBe(700)
    await goBack(user)
    expect(page.offset).toBe(300)

    // Opened again, it is a new visit.
    await user.click(within(await list('Podcasts')).getByRole('button', { name: /The Example Show/ }))
    await list('Episodes')
    expect(page.offset).toBe(0)
  })

  it('comes back to the same place in Search from a preview, and from a podcast', async () => {
    const data = library()
    data.listInDirectory({ ...show, author: null, feedUrl: 'https://feeds.example.com/show.xml' })
    const { user } = await launch(data)
    await tapTab(user, 'Search')
    for (const title of [rome.title, show.title]) {
      const row = await rowIn('Top shows', title)
      page.scroll(500)
      await user.click(row)
      await list('Episodes')
      expect(page.offset).toBe(0)

      await goBack(user)
      expect(page.offset).toBe(500)
    }
  })
})

describe('opening a tab', () => {
  it('shows it from its top, wherever the last screen was, and whether or not it is underneath', async () => {
    const { user } = await launch()
    page.scroll(700)
    await tapTab(user, 'Queue')
    expect(page.offset).toBe(0)

    page.scroll(300)
    await openShowNotes(user, await rowIn('Queued episodes', third.title))
    await tapTab(user, 'Queue')
    expect(page.offset).toBe(0)

    await tapTab(user, 'Latest')
    await list('Latest episodes')
    expect(page.offset).toBe(0)
  })

  it('takes the tab already showing to its top', async () => {
    const { user } = await launch()
    page.scroll(700)
    await tapTab(user, 'Latest')
    expect(page.offset).toBe(0)
  })

  it('shows Settings from its top', async () => {
    const { user } = await launch()
    page.scroll(700)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(page.offset).toBe(0)
  })
})

/** Opens Now Playing from the mini player. */
async function openNowPlaying(user: User) {
  await user.click(within(miniPlayer()).getByRole('button', { name: /Episode 2: The Sequel/ }))
  await screen.findByRole('button', { name: 'Close now playing' })
}

const closeNowPlaying = (user: User) => user.click(screen.getByRole('button', { name: 'Close now playing' }))

describe('Now Playing', () => {
  it('closes to the same place in the screen under it', async () => {
    const { user } = await launch()
    page.scroll(700)
    await openNowPlaying(user)
    expect(page.offset).toBe(0)

    await closeNowPlaying(user)
    await list('Latest episodes')
    expect(page.offset).toBe(700)
  })

  it('does so too after its own show notes', async () => {
    const { user } = await launch()
    page.scroll(700)
    await openNowPlaying(user)
    page.scroll(40)
    await user.click(screen.getByRole('button', { name: 'Show notes' }))
    expect(page.offset).toBe(0)

    await goBack(user)
    expect(page.offset).toBe(40)
    await closeNowPlaying(user)
    await list('Latest episodes')
    expect(page.offset).toBe(700)
  })

  it('returns to the place from its show notes once its chapters are there', async () => {
    isLoading = () => screen.queryByRole('button', { name: 'Close now playing' }) !== null && screen.queryByText(/Show all chapters/) === null
    const { user } = await launch()
    await openNowPlaying(user)
    await screen.findByRole('button', { name: /Show all chapters/ })
    page.scroll(40)
    await user.click(screen.getByRole('button', { name: 'Show notes' }))

    await goBack(user)
    await screen.findByRole('button', { name: /Show all chapters/ })
    expect(page.offset).toBe(40)
  })

  it('over the show notes of its own episode, opens them from the top, and still leads back to the list', async () => {
    const { user } = await launch()
    page.scroll(700)
    await openShowNotes(user, await rowIn('Latest episodes', second.title))
    page.scroll(90)
    await openNowPlaying(user)
    await user.click(screen.getByRole('button', { name: 'Show notes' }))
    expect(page.offset).toBe(0)

    await goBack(user)
    await closeNowPlaying(user)
    await list('Latest episodes')
    expect(page.offset).toBe(700)
  })

  it('returns to show notes under it where they were left', async () => {
    const { user } = await launch()
    await openShowNotes(user, await rowIn('Latest episodes', first.title))
    page.scroll(90)
    await openNowPlaying(user)
    await closeNowPlaying(user)
    await waitFor(() => expect(page.offset).toBe(90))
  })

  it('leads to the Queue at its top, even when that is the screen under it', async () => {
    const { user } = await launch()
    await tapTab(user, 'Queue')
    page.scroll(700)
    await openNowPlaying(user)
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: /Queue/ }))
    await list('Queued episodes')
    expect(page.offset).toBe(0)
  })
})

describe('a list that isn’t ready when the listener comes back', () => {
  /** Leaves In Progress, of which the phone keeps no copy, from `from` down, and comes back while it loads again. */
  async function comeBackToLoading(from: number) {
    const data = library()
    const observe = data.observeInProgress
    let held: (() => void)[] | null = null
    data.observeInProgress = (observer) => {
      if (!held) return observe(observer)
      let stop: (() => void) | undefined
      held.push(() => (stop = observe(observer)))
      return () => stop?.()
    }
    const { user } = await launch(data)
    await openInProgress(user)
    const row = await rowIn('In progress', second.title)
    page.scroll(from)
    await openShowNotes(user, row)
    held = []
    await goBack(user)
    screen.getByText('Loading episodes…')
    expect(page.offset).toBe(0)
    // As the browser says of the last screen's offset not fitting this one.
    fireEvent.scroll(window)
    return {
      user,
      data,
      async arrive() {
        await act(async () => held?.forEach((start) => start()))
        await list('In progress')
      },
    }
  }

  it('returns to the place once it has', async () => {
    const app = await comeBackToLoading(700)
    await app.arrive()
    expect(page.offset).toBe(700)
  })

  it('goes as far as it can if it is now shorter, and stays put once the listener uses it', async () => {
    const app = await comeBackToLoading(700)
    room = 250
    await app.arrive()
    expect(page.offset).toBe(250)

    room = 10_000
    await openActions(app.user, await rowIn('In progress', second.title))
    expect(page.offset).toBe(250)
  })

  it('stays put if it is now shorter, though it grows before the listener uses it', async () => {
    const app = await comeBackToLoading(700)
    room = 250
    await app.arrive()
    expect(page.offset).toBe(250)

    room = 10_000
    const podcastId = app.data.podcastIdFor('https://feeds.example.com/show.xml')!
    await saveOn(app.data.anotherDevice(), 'first', podcastId, { positionSeconds: 60 })
    await rowIn('In progress', first.title)
    expect(page.offset).toBe(250)
  })

  it('returns to the place in a screen that fills in by stages', async () => {
    const { data, device, user } = await launch()
    await openShowNotes(user, await rowIn('Latest episodes', first.title))
    page.scroll(700)
    await openNowPlaying(user)
    data.holdShowNotes()
    await closeNowPlaying(user)
    await screen.findByText('Loading show notes…')
    expect(page.offset).toBe(0)

    // Its heading gains a line, while its notes are still to come.
    loadingRoom = 250
    act(() => device.goOffline())
    screen.getByText('Not available offline')
    await waitFor(() => expect(page.offset).toBe(250))

    await act(async () => data.releaseShowNotes())
    expect(screen.queryByText('Loading show notes…')).not.toBeInTheDocument()
    expect(page.offset).toBe(700)
  })

  it('leaves the listener where they scrolled to first', async () => {
    const app = await comeBackToLoading(700)
    loadingRoom = 200
    page.scroll(120)
    await app.arrive()
    expect(page.offset).toBe(120)
  })

  it('leaves the listener who has a finger moving on the screen alone', async () => {
    const app = await comeBackToLoading(700)
    await pull(40)
    await app.arrive()
    expect(page.offset).toBe(0)
  })
})

describe('what is kept', () => {
  const filter = (name: RegExp) => screen.findByRole('button', { name })

  it('keeps the Latest filter through show notes and other tabs, and forgets it and every place on signing out', async () => {
    const { user } = await launch()
    await user.click(await filter(/Under 30 min/))
    await tapTab(user, 'Queue')
    await tapTab(user, 'Latest')
    expect(await filter(/Under 30 min/)).toHaveAttribute('aria-pressed', 'true')

    page.scroll(300)
    await openShowNotes(user, await rowIn('Latest episodes', short.title))
    await goBack(user)
    expect(await filter(/Under 30 min/)).toHaveAttribute('aria-pressed', 'true')
    expect(page.offset).toBe(300)

    await signOutFromSettings(user)
    await user.type(await screen.findByLabelText('Email'), owner.email)
    await user.type(screen.getByLabelText('Password'), owner.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await filter(/^All/)).toHaveAttribute('aria-pressed', 'true')
    expect(page.offset).toBe(0)
  })
})
