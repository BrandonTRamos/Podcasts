import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download, loadLength } from './test/nativePlayback'
import { elsewhere, first, owner, rome, second, show } from './test/shows'
import { miniPlayer, openPreview, openShowNotes, plays, setIphoneVisibility } from './test/ui'

// Going back to the screen the listener came from.

const other = { title: 'Another Show' }
const pilot = { title: 'Rome 1', publishedAt: null, durationSeconds: 600, enclosureUrl: 'https://media.example.com/rome/1.mp3' }

let offset = 0
beforeEach(() => {
  offset = 0
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => offset)
  vi.spyOn(window, 'scrollTo').mockImplementation(((_x: number, y: number) => {
    offset = y
  }) as typeof window.scrollTo)
})
afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

function scroll(to: number) {
  offset = to
  fireEvent.scroll(window)
}

/** Two shows, the first with a started episode and a queued one, and a third show only in the directory. */
function library() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  data.ingest(podcastId, [{ ...first, id: 'first' }, { ...second, id: 'second' }])
  const otherId = data.seedPodcast('https://feeds.example.com/other.xml', other)
  data.ingest(otherId, [{ ...elsewhere, id: 'elsewhere' }])
  data.seedEpisodeState({ episodeId: 'second', podcastId, positionSeconds: 600, played: false, queueOrder: 1 })
  data.listInDirectory(rome)
  data.publishPreview(rome.feedUrl, { ...rome, episodes: [pilot] })
  return { data, podcastId, otherId }
}

async function launch(data: FakeDataApi, device = new FakeDevice()) {
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const { unmount } = render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  const user = userEvent.setup()
  return {
    user,
    native,
    device,
    /** iOS closes the app in the background, and the listener comes back to it. */
    async relaunch() {
      await setIphoneVisibility({ native }, 'hidden')
      unmount()
      Reflect.deleteProperty(document, 'visibilityState')
      return launch(data, device)
    },
  }
}

type Launched = Awaited<ReturnType<typeof launch>>
type User = Launched['user']

const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name })
const expectTab = (name: string) =>
  expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { current: 'page' })).toHaveAccessibleName(name)
const expectScreen = async (title: string) => expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
const back = () => screen.getByRole('button', { name: /^Back to/ })
const main = () => within(screen.getByRole('main'))

async function goBack(user: User, to: string) {
  expect(back()).toHaveTextContent(new RegExp(`^${to}$`))
  await user.click(back())
}

async function rowIn(list: string, title: string) {
  return within(await screen.findByRole('list', { name: list })).getByRole('heading', { name: title }).closest('li')!
}

const openCover = async (user: User, title: string, area: Pick<typeof screen, 'findAllByRole'> = main()) =>
  user.click((await area.findAllByRole('button', { name: `Open podcast ${title}` }))[0])
const openMiniCover = (user: User, title: string) => openCover(user, title, within(miniPlayer()))
const openEpisode = async (user: User, list: string, title: string) => openShowNotes(user, await rowIn(list, title))

async function play(user: User, list: string, title: string) {
  await user.click(within(await rowIn(list, title)).getByRole('button', { name: plays(title) }))
}

async function openNowPlaying(user: User, title: string) {
  await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(title) }))
  await screen.findByRole('button', { name: 'Close now playing' })
}
const closeNowPlaying = (user: User) => user.click(screen.getByRole('button', { name: 'Close now playing' }))

describe('going back', () => {
  it('returns from a cover on Latest to Latest, which stays selected', async () => {
    const { user } = await launch(library().data)
    await openCover(user, show.title)
    await expectScreen(show.title)
    expectTab('Latest')

    await openEpisode(user, 'Episodes', first.title)
    await expectScreen(first.title)
    expectTab('Latest')

    await goBack(user, show.title)
    await expectScreen(show.title)
    await goBack(user, 'Latest')
    await expectScreen('Latest')
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument()
  })
})

describe('going back through several levels', () => {
  const fromLibrary = async ({ user }: Launched) => {
    await user.click(tab('Library'))
    await user.click(within(await screen.findByRole('list', { name: 'Podcasts' })).getByRole('button', { name: /The Example Show/ }))
  }

  it.each<[string, (app: Launched) => Promise<void>]>([
    ['Latest', async ({ user }) => openEpisode(user, 'Latest episodes', second.title)],
    ['Library', async (app) => {
      await fromLibrary(app)
      await openEpisode(app.user, 'Episodes', second.title)
    }],
    ['Queue', async ({ user }) => {
      await user.click(tab('Queue'))
      await openEpisode(user, 'Queued episodes', second.title)
    }],
    ['Downloads', async (app) => {
      await download(app, second.title, await rowIn('Latest episodes', second.title))
      await app.user.click(tab('Downloads'))
      await openEpisode(app.user, 'Downloaded episodes', second.title)
    }],
    ['Search', async ({ user }) => {
      await user.click(tab('Search'))
      await openMiniCover(user, show.title)
      await openEpisode(user, 'Episodes', second.title)
    }],
  ])('retraces each step from %s, which stays selected', async (name, reach) => {
    const app = await launch(library().data)
    const { user } = app
    await play(user, 'Latest episodes', name === 'Search' ? first.title : elsewhere.title)
    await reach(app)
    await expectScreen(second.title)
    expectTab(name)

    if (name === 'Search') {
      await goBack(user, show.title)
      await expectScreen(show.title)
      expectTab(name)
    } else {
      await openMiniCover(user, other.title)
      await expectScreen(other.title)
      await openEpisode(user, 'Episodes', elsewhere.title)
      await expectScreen(elsewhere.title)
      expectTab(name)
      await goBack(user, other.title)
      await expectScreen(other.title)
      await goBack(user, 'Episode')
      await expectScreen(second.title)
      expectTab(name)
      if (name === 'Library') await goBack(user, show.title)
    }
    await goBack(user, name)
    await expectScreen(name)
  })

  it('names In Progress, and Settings, when they are underneath', async () => {
    const { user } = await launch(library().data)
    await play(user, 'Latest episodes', elsewhere.title)
    await user.click(tab('Library'))
    await user.click(screen.getByRole('tab', { name: 'In Progress' }))
    await openCover(user, show.title)
    await goBack(user, 'In Progress')

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await expectScreen('Settings')
    expectTab('Library')
    await openMiniCover(user, other.title)
    await goBack(user, 'Settings')
    await expectScreen('Settings')
    await goBack(user, 'In Progress')
    expect(screen.getByRole('tab', { name: 'In Progress', selected: true })).toBeInTheDocument()
  })

  it('returns through a preview and its episode', async () => {
    const { user } = await launch(library().data)
    await openPreview(user, rome.title)
    await openEpisode(user, 'Episodes', pilot.title)
    expectTab('Search')
    await goBack(user, rome.title)
    await expectScreen(rome.title)
    await goBack(user, 'Search')
    await expectScreen('Search')
  })

  it('restores the place in each screen underneath', async () => {
    const { user } = await launch(library().data)
    await screen.findByRole('list', { name: 'Latest episodes' })
    scroll(700)
    await openEpisode(user, 'Latest episodes', first.title)
    scroll(90)
    await openCover(user, show.title)
    expect(offset).toBe(0)
    await goBack(user, 'Episode')
    expect(offset).toBe(90)
    await goBack(user, 'Latest')
    expect(offset).toBe(700)
  })
})

describe('choosing a tab', () => {
  it.each(['Latest', 'Queue'])('starts a new history at %s', async (name) => {
    const { user } = await launch(library().data)
    await openEpisode(user, 'Latest episodes', first.title)
    await openCover(user, show.title)
    await user.click(tab(name))
    await expectScreen(name)
    expectTab(name)
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument()
  })

  it('scrolls the current tab to its top', async () => {
    const { user } = await launch(library().data)
    scroll(500)
    await user.click(tab('Latest'))
    expect(offset).toBe(0)
  })
})

describe('the Settings gear', () => {
  const gear = () => screen.queryByRole('button', { name: 'Settings' })

  it('shows on each tab’s screen and on no screen opened from one', async () => {
    const { user } = await launch(library().data)
    for (const name of ['Library', 'Queue', 'Downloads', 'Search', 'Latest']) {
      await user.click(tab(name))
      expect(gear()).toBeInTheDocument()
    }
    await openEpisode(user, 'Latest episodes', first.title)
    expect(gear()).not.toBeInTheDocument()
    await openCover(user, show.title)
    await expectScreen(show.title)
    expect(gear()).not.toBeInTheDocument()
    await openPreview(user, rome.title)
    expect(gear()).not.toBeInTheDocument()
    await user.click(tab('Search'))
    await user.click(gear()!)
    expectTab('Search')
    expect(gear()).not.toBeInTheDocument()
    await goBack(user, 'Search')
    expect(gear()).toBeInTheDocument()
  })
})

describe('a screen opened from Now Playing', () => {
  it.each<[string, string, (user: User) => Promise<void>]>([
    ['a podcast', show.title, (user) => openCover(user, show.title)],
    ['an episode', first.title, (user) => user.click(screen.getByRole('button', { name: 'Show notes' }))],
  ])('leads back from %s to Now Playing, over the screen beneath', async (_, title, open) => {
    const { user } = await launch(library().data)
    await play(user, 'Latest episodes', first.title)
    await openCover(user, other.title)
    await openNowPlaying(user, first.title)
    await open(user)
    await expectScreen(title)
    expectTab('Latest')

    await goBack(user, 'Now Playing')
    await closeNowPlaying(user)
    await expectScreen(other.title)
  })

  it('leads back from a preview to Now Playing', async () => {
    const { user } = await launch(library().data)
    await openPreview(user, rome.title)
    await play(user, 'Episodes', pilot.title)
    await user.click(tab('Latest'))
    await openNowPlaying(user, pilot.title)
    await openCover(user, rome.title)
    await expectScreen(rome.title)
    expectTab('Latest')
    await goBack(user, 'Now Playing')
    await closeNowPlaying(user)
    await expectScreen('Latest')
  })

  it('still does after iOS closed the app', async () => {
    const app = await launch(library().data)
    await play(app.user, 'Latest episodes', first.title)
    await openNowPlaying(app.user, first.title)
    await openCover(app.user, show.title)
    const { user } = await app.relaunch()
    await expectScreen(show.title)
    await waitFor(() => expect(back()).toHaveTextContent('Now Playing'))
    await goBack(user, 'Now Playing')
    await closeNowPlaying(user)
    await expectScreen('Latest')
  })

  it('leads back to the screen beneath once nothing is loaded', async () => {
    const { data, podcastId } = library()
    const device = new FakeDevice()
    device.library(owner).set('view', JSON.stringify({
      screen: { name: 'episode', episode: { ...first, id: 'first', podcastId }, from: { name: 'queue' }, fromNowPlaying: true },
      nowPlayingOpen: false,
    }))
    const { user } = await launch(data, device)
    await expectScreen(first.title)
    await goBack(user, 'Queue')
    await expectScreen('Queue')
  })
})

describe('opening a screen again', () => {
  it('goes back to the screen directly underneath', async () => {
    const { user } = await launch(library().data)
    await openCover(user, show.title)
    await user.click(screen.getByRole('button', { name: 'Unplayed' }))
    await openEpisode(user, 'Episodes', first.title)
    await openCover(user, show.title)
    await expectScreen(show.title)
    expect(await screen.findByRole('button', { name: 'Unplayed' })).toHaveAttribute('aria-pressed', 'true')
    await goBack(user, 'Latest')
    await expectScreen('Latest')
  })

  it('scrolls the podcast already on top to its top', async () => {
    const { user } = await launch(library().data)
    await play(user, 'Latest episodes', first.title)
    await openCover(user, show.title)
    await screen.findByRole('list', { name: 'Episodes' })
    scroll(400)
    await openMiniCover(user, show.title)
    expect(offset).toBe(0)
    await goBack(user, 'Latest')
    await expectScreen('Latest')
  })

  it('keeps ten entries, dropping the oldest above the tab', async () => {
    const data = fakeDataApi()
    const ids = Array.from({ length: 11 }, (_, i) => {
      const podcastId = data.seedPodcast(`https://feeds.example.com/${i}.xml`, { title: `Show ${i}` })
      const [episodeId] = data.ingest(podcastId, [{ ...first, title: `Part ${i}`, enclosureUrl: `https://media.example.com/${i}.mp3` }])
      if (i > 0) data.seedEpisodeState({ episodeId, podcastId, positionSeconds: 0, played: false, queueOrder: i })
      return episodeId
    })
    const { user, native } = await launch(data)
    await play(user, 'Latest episodes', 'Part 0')
    await waitFor(() => expect(native.audio.queue[0]?.episode.id).toBe(ids[1]))
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) {
        await loadLength(native, 2700)
        await waitFor(() => expect(native.audio.queue[0]?.episode.id).toBe(ids[i]))
        await act(async () => native.audio.playToEnd())
      }
      await openMiniCover(user, `Show ${i}`)
      await expectScreen(`Show ${i}`)
    }
    for (let i = 9; i >= 2; i--) await goBack(user, `Show ${i}`)
    await goBack(user, 'Latest')
    await expectScreen('Latest')
  })
})

describe('each visit to a podcast', () => {
  const searchBox = () => screen.findByRole('searchbox', { name: 'Search episodes' })
  const unplayed = () => screen.findByRole('button', { name: 'Unplayed' })

  it('keeps its own tab, search and filter while in the history', async () => {
    const { user } = await launch(library().data)
    await play(user, 'Latest episodes', elsewhere.title)
    await openCover(user, show.title)
    await user.click(await unplayed())
    await user.click(screen.getByRole('button', { name: 'Search episodes' }))
    await user.type(await searchBox(), 'sequel')
    await user.click(screen.getByRole('tab', { name: 'Recently Added' }))

    await openMiniCover(user, other.title)
    await expectScreen(other.title)
    expect(await unplayed()).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('tab', { name: 'Episodes', selected: true })).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()

    await goBack(user, show.title)
    expect(await unplayed()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('tab', { name: 'Recently Added', selected: true })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Episodes' }))
    expect(await searchBox()).toHaveValue('sequel')
  })
})

describe('subscribing and unsubscribing', () => {
  async function unsubscribe(user: User, title: string) {
    await user.click(await screen.findByRole('button', { name: 'Show details' }))
    await user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    const dialog = screen.getByRole('alertdialog', { name: `Unsubscribe from ${title}?` })
    await user.click(within(dialog).getByRole('button', { name: 'Unsubscribe' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  }

  it('puts the podcast in its preview’s place', async () => {
    const { data } = library()
    const { user } = await launch(data)
    await openPreview(user, rome.title)
    await play(user, 'Episodes', pilot.title)
    await user.click(tab('Queue'))
    await openMiniCover(user, rome.title)
    await user.click(await screen.findByRole('button', { name: 'Subscribe' }))
    act(() => data.finishSubscribing())
    await screen.findByRole('button', { name: 'Show details' })
    expectTab('Queue')
    await goBack(user, 'Queue')
    await expectScreen('Queue')
  })

  it('drops the podcast’s screens and shows the nearest left', async () => {
    const { user } = await launch(library().data)
    await play(user, 'Latest episodes', elsewhere.title)
    await openEpisode(user, 'Latest episodes', first.title)
    await openMiniCover(user, other.title)
    await expectScreen(other.title)
    await unsubscribe(user, other.title)

    await expectScreen(first.title)
    await openCover(user, show.title)
    await unsubscribe(user, show.title)
    await expectScreen('Latest')
    expectTab('Latest')
  })

  it('drops screens about the podcast further down', async () => {
    const { data, podcastId, otherId } = library()
    const device = new FakeDevice()
    device.library(owner).set('view', JSON.stringify({
      history: [
        { name: 'queue' },
        { name: 'episode', episode: { ...first, id: 'first', podcastId } },
        { name: 'podcast', podcastId: otherId },
        { name: 'episode', episode: { ...second, id: 'second', podcastId } },
        { name: 'podcast', podcastId },
      ],
      nowPlayingOpen: false,
    }))
    const { user } = await launch(data, device)
    await unsubscribe(user, show.title)
    await expectScreen(other.title)
    await goBack(user, 'Queue')
    await expectScreen('Queue')
  })
})

describe('after iOS closed the app', () => {
  it('restores the history and each podcast’s tab', async () => {
    const app = await launch(library().data)
    await app.user.click(tab('Queue'))
    await openEpisode(app.user, 'Queued episodes', second.title)
    await openCover(app.user, show.title)
    await app.user.click(await screen.findByRole('tab', { name: 'Recently Added' }))

    const { user } = await app.relaunch()
    await expectScreen(show.title)
    expectTab('Queue')
    expect(await screen.findByRole('tab', { name: 'Recently Added', selected: true })).toBeInTheDocument()
    await goBack(user, 'Episode')
    await expectScreen(second.title)
    await goBack(user, 'Queue')
    await expectScreen('Queue')
  })

  it('opens Search in place of a history holding a preview, and keeps nothing of it', async () => {
    const app = await launch(library().data)
    await openPreview(app.user, rome.title)
    await play(app.user, 'Episodes', pilot.title)
    await app.user.click(tab('Latest'))
    await openEpisode(app.user, 'Latest episodes', first.title)
    await openMiniCover(app.user, rome.title)
    await expectScreen(rome.title)

    await setIphoneVisibility(app, 'hidden')
    expect(app.device.library(owner).get('view')).not.toContain(rome.feedUrl)
    await app.relaunch()
    await expectScreen('Search')
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument()
  })

  const kept = (view: object) => {
    const device = new FakeDevice()
    device.library(owner).set('view', JSON.stringify({ nowPlayingOpen: false, ...view }))
    return device
  }

  it('opens an episode kept by the previous version, over its podcast and tab', async () => {
    const { data, podcastId } = library()
    const { user } = await launch(data, kept({
      screen: {
        name: 'episode', episode: { ...first, id: 'first', podcastId },
        from: { name: 'podcast', podcastId, from: 'search' }, fromNowPlaying: false,
      },
      libraryView: 'podcasts',
      podcastView: 'recentlyAdded',
    }))
    await expectScreen(first.title)
    expectTab('Search')
    await waitFor(() => expect(back()).toHaveTextContent(show.title))
    await goBack(user, show.title)
    expect(await screen.findByRole('tab', { name: 'Recently Added', selected: true })).toBeInTheDocument()
    await goBack(user, 'Search')
    await expectScreen('Search')
  })

  it.each([
    ['a podcast', (podcastId: string) => ({ name: 'podcast', podcastId }), show.title, 'Library'],
    ['Settings', () => ({ name: 'settings' }), 'Settings', 'Latest'],
  ])('opens %s kept by the previous version', async (_, saved, title, root) => {
    const { data, podcastId } = library()
    const { user } = await launch(data, kept({ screen: saved(podcastId) }))
    await expectScreen(title)
    expectTab(root)
    await goBack(user, root)
    await expectScreen(root)
  })

  it('opens Latest if the kept history makes no sense', async () => {
    await launch(library().data, kept({ history: [{ name: 'settings' }] }))
    await expectScreen('Latest')
  })
})
