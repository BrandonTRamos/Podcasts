import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { assembleIphoneServices } from './iphoneAssembly'
import { memoryText, type TextStore } from './playbackLog'
import type { DataApi, Episode, Observer } from './services'
import { FakeDevice, fakeDataApi, FakeNativeBridge } from './test/fakes'
import { standInBackend, standInData } from './test/standInBackend'
import { chooseAction, chooseLibraryAction, openLibrary } from './test/ui'

// The stand-in backend that the simulator's build of the app runs on: the
// stand-in data service, keeping its records where it is told to, and Amplify's
// own sign-in over the stand-in Cognito. Native code is the stand-in bridge.

/** What an observation delivers first. */
function firstOf<T>(observe: (observer: Observer<T>) => () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = observe({
      next: (value) => {
        resolve(value)
        queueMicrotask(stop)
      },
      error: () => reject(new Error('The observation failed')),
    })
  })
}

const queueTitles = async (data: DataApi) =>
  (await firstOf(data.observeQueue)).entries
    .sort((a, b) => a.state.queueOrder! - b.state.queueOrder!)
    .map(({ episode }) => episode.title)

describe('the stand-in data service, given somewhere to keep its records', () => {
  it('has what was saved to it when it is built again over the same place', async () => {
    const records = memoryText()
    const first = fakeDataApi({ keptIn: records })
    const showId = first.seedPodcast('https://feeds.example.com/show.xml', { title: 'The Example Show' })
    const otherId = first.seedPodcast('https://feeds.example.com/other.xml', { title: 'Another Show' })
    const [one, two, three] = first.ingest(showId, [
      { title: 'One', publishedAt: '2026-11-01T08:00:00.000Z', durationSeconds: 600 },
      { title: 'Two', publishedAt: '2026-11-02T08:00:00.000Z', durationSeconds: 600 },
      { title: 'Three', publishedAt: '2026-11-03T08:00:00.000Z', durationSeconds: 600, showNotes: '<p>Notes</p>' },
    ])
    await first.saveEpisodeState(one, showId, { positionSeconds: 125 }, '2026-12-01T10:00:00.000Z')
    await first.saveEpisodeState(three, showId, { queueOrder: 1 }, '2026-12-01T10:00:00.000Z')
    await first.saveEpisodeState(two, showId, { queueOrder: 2 }, '2026-12-01T10:00:00.000Z')
    await first.saveEpisodeState(one, showId, { played: true }, '2026-12-01T11:00:00.000Z')
    const { id: categoryId } = await first.createCategory('Mornings')
    await first.renameCategory(categoryId, 'Early')
    await first.placePodcast(otherId, categoryId, 1)
    await first.placeFavorite(showId, 1)
    await first.unsubscribe(otherId)

    const again = fakeDataApi({ keptIn: records })

    expect(await firstOf(again.observePodcasts)).toEqual([
      expect.objectContaining({ id: showId, title: 'The Example Show', favoriteOrder: 1 }),
    ])
    expect((await firstOf<Episode[]>((observer) => again.observeEpisodes(showId, observer))).map(({ title }) => title)).toEqual([
      'One',
      'Two',
      'Three',
    ])
    expect(await again.getShowNotes(three)).toBe('<p>Notes</p>')
    expect(await firstOf(again.observeCategories)).toEqual([{ id: categoryId, name: 'Early' }])
    expect(await queueTitles(again)).toEqual(['Three', 'Two'])
    expect(again.savedState(one)).toMatchObject({ positionSeconds: 125, played: true, queueOrder: null })
    // Each state keeps when its change was made: an older change still loses to it.
    await again.saveEpisodeState(one, showId, { played: false }, '2026-12-01T10:30:00.000Z')
    expect(again.savedState(one)).toMatchObject({ played: true })
    // New records don't take the IDs of those kept.
    const [four] = again.ingest(showId, [{ title: 'Four', publishedAt: '2026-11-04T08:00:00.000Z', durationSeconds: 600 }])
    expect([one, two, three]).not.toContain(four)
  })
})

describe('the stand-in data service, started from a library chosen by name', () => {
  it('can start empty', async () => {
    const data = standInData({ library: 'empty', keptIn: memoryText() })
    expect(await firstOf(data.observePodcasts)).toEqual([])
  })

  it('can start with a show and a few episodes, whose artwork asks the network for nothing', async () => {
    const data = standInData({ library: 'one show', keptIn: memoryText() })
    const podcasts = await firstOf(data.observePodcasts)
    expect(podcasts).toEqual([expect.objectContaining({ title: 'The Example Show' })])
    expect(podcasts[0].artworkUrl).toMatch(/^data:image\//)
    const episodes = await firstOf<Episode[]>((observer) => data.observeEpisodes(podcasts[0].id, observer))
    expect(episodes.length).toBeGreaterThanOrEqual(3)
  })

  it('is not filled again over records kept before, so what was saved stays', async () => {
    const records = memoryText()
    const first = standInData({ library: 'one show', keptIn: records })
    const [show] = await firstOf(first.observePodcasts)
    await first.unsubscribe(show.id)

    const again = standInData({ library: 'one show', keptIn: records })

    expect(await firstOf(again.observePodcasts)).toEqual([])
  })

  it('can start with a show whose episodes are the tones on the runner’s audio server, as long as they are', async () => {
    const data = standInData({ library: 'tones', keptIn: memoryText(), audioServer: 'http://127.0.0.1:49152' })
    const [show] = await firstOf(data.observePodcasts)
    expect(show).toMatchObject({ title: 'The Tone Show', artworkUrl: expect.stringMatching(/^data:image\//) })
    const episodes = await firstOf<Episode[]>((observer) => data.observeEpisodes(show.id, observer))
    expect(episodes.map(({ title, enclosureUrl, durationSeconds }) => ({ title, enclosureUrl, durationSeconds }))).toEqual(
      expect.arrayContaining([
        { title: 'A minute of tone', enclosureUrl: 'http://127.0.0.1:49152/tone-60s.m4a', durationSeconds: 60 },
        { title: 'Ten seconds of tone', enclosureUrl: 'http://127.0.0.1:49152/tone-10s.m4a', durationSeconds: 10 },
        { title: 'Five seconds of tone', enclosureUrl: 'http://127.0.0.1:49152/tone-5s.m4a', durationSeconds: 5 },
      ]),
    )
  })

  it('refuses the tones if it was told of no audio server', () => {
    expect(() => standInData({ library: 'tones', keptIn: memoryText(), audioServer: null })).toThrow(/audio server/)
  })

  it('refuses a library that it has no such name for', () => {
    expect(() => standInData({ library: 'no such library', keptIn: memoryText() })).toThrow(/no such library/)
  })
})

describe('the app on the stand-in backend', () => {
  /** What the page asked the network for, other than Cognito. */
  let asked: string[]

  beforeEach(() => {
    asked = []
    // Anything that gets past the stand-in Cognito fails, as with no network.
    vi.stubGlobal('fetch', async (url: unknown) => {
      asked.push(String(url))
      throw new TypeError('Failed to fetch')
    })
  })

  afterEach(() => {
    expect(asked).toEqual([])
    vi.unstubAllGlobals()
  })

  type Phone = { native: FakeNativeBridge; device: FakeDevice; records: TextStore }

  const newPhone = (): Phone => ({ native: new FakeNativeBridge(), device: new FakeDevice(), records: memoryText() })

  /** Opens the app as the simulator's build does, on the stand-in backend with this library. */
  function launch({ native, device, records }: Phone, library = 'one show') {
    const services = assembleIphoneServices({
      bridge: native.openPage(),
      device,
      logText: device.logText,
      backend: standInBackend({ library, keptIn: records }),
    })
    const { unmount } = render(<App services={services} />)
    return { user: userEvent.setup(), unmount }
  }

  /**
   * Ends the app and opens it again, with the same keychain and records. What
   * the app keeps on the device for itself is gone, as when iOS empties web
   * storage, so what it shows is what the records kept.
   */
  function relaunch(phone: Phone, app: { unmount: () => void }) {
    app.unmount()
    const next = { ...phone, native: phone.native.endApp(), device: new FakeDevice() }
    return { phone: next, app: launch(next) }
  }

  async function signIn({ user }: { user: ReturnType<typeof userEvent.setup> }) {
    await user.type(await screen.findByLabelText('Email'), 'listener@example.com')
    await user.type(screen.getByLabelText('Password'), 'any password at all')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
  }

  const appOpen = () => screen.findByRole('navigation', { name: 'Sections' })

  async function openShow({ user }: { user: ReturnType<typeof userEvent.setup> }) {
    await openLibrary(user)
    await user.click(within(await screen.findByRole('list', { name: 'Podcasts' })).getByRole('button', { name: /The Example Show/ }))
    return screen.findByRole('list', { name: 'Episodes' })
  }

  const row = (episodes: HTMLElement, title: string) =>
    within(episodes).getAllByRole('listitem').find((item) => within(item).queryByRole('heading', { name: title }))!

  it('signs in through Amplify, and shows the named library', async () => {
    const app = launch(newPhone())
    await signIn(app)
    await appOpen()
    const episodes = await openShow(app)
    expect(within(episodes).getByRole('heading', { name: 'Episode 1: The Beginning' })).toBeInTheDocument()
  })

  it('opens signed in again, with the place and the queue as they were left', async () => {
    const phone = newPhone()
    const app = launch(phone)
    await signIn(app)
    let episodes = await openShow(app)
    await app.user.click(within(row(episodes, 'Episode 2: The Sequel')).getByRole('button', { name: 'Episode 2: The Sequel' }))
    await act(async () => phone.native.audio.playTo(40, 60))
    await app.user.click(await screen.findByRole('button', { name: 'Pause Episode 2: The Sequel' }))
    await chooseAction(app.user, row(episodes, 'Episode 3: The Finale'), 'Add to queue')

    const again = relaunch(phone, app)

    await appOpen()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    episodes = await openShow(again.app)
    expect(within(row(episodes, 'Episode 2: The Sequel')).getByText('20 sec left')).toBeInTheDocument()
    await again.app.user.click(screen.getByRole('button', { name: 'Queue' }))
    const queue = await screen.findByRole('list', { name: 'Queued episodes' })
    expect(within(queue).getByRole('heading', { name: 'Episode 3: The Finale' })).toBeInTheDocument()
  })

  it('opens on the sign-in screen once signed out', async () => {
    const phone = newPhone()
    const app = launch(phone)
    await signIn(app)
    await appOpen()
    await openLibrary(app.user)
    await chooseLibraryAction(app.user, 'Sign out')
    expect(await screen.findByLabelText('Password')).toBeInTheDocument()

    relaunch(phone, app)

    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
  })

  it('signs out once opened again signed in, and then opens on the sign-in screen', async () => {
    const phone = newPhone()
    const app = launch(phone)
    await signIn(app)
    await appOpen()

    const again = relaunch(phone, app)
    await appOpen()
    await openLibrary(again.app.user)
    await chooseLibraryAction(again.app.user, 'Sign out')
    expect(await screen.findByLabelText('Password')).toBeInTheDocument()

    relaunch(again.phone, again.app)

    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
  })
})
