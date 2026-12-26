import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download, playback, playTo, startDownload } from './test/nativePlayback'
import { chooseAction, heardShare, openActions, openExampleShow, openLibrary, openPreview, pauses, plays } from './test/ui'
import { owner, rome, show } from './test/shows'

// The row that Latest, In Progress, a podcast's page and a podcast's preview share.

const HOUR = 3600
const day = (month: number, date: number, year = 2026) => new Date(year, month - 1, date, 12).toISOString()

const started = { title: 'Half Heard', publishedAt: day(12, 14), durationSeconds: HOUR, showNotes: '<p>Notes on it.</p>' }
const startedUnmeasured = { title: 'Half Heard, Length Unknown', publishedAt: day(12, 13), durationSeconds: null }
const fresh = { title: 'Never Started', publishedAt: day(12, 12), durationSeconds: 2700 }
const unmeasured = { title: 'Never Started, Length Unknown', publishedAt: day(12, 11), durationSeconds: null }
const heard = { title: 'Heard', publishedAt: day(12, 10), durationSeconds: 1800 }
const lastYear = { title: 'From Last Year', publishedAt: day(12, 30, 2025), durationSeconds: 600 }
const all = [started, startedUnmeasured, fresh, unmeasured, heard, lastYear]

const placeIn = { started: 1200, startedUnmeasured: 720 }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 21, 9) })
})

afterEach(() => {
  vi.useRealTimers()
})

async function launch() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const ids = data.ingest(podcastId, all)
  const idOf = (title: string) => ids[all.findIndex((episode) => episode.title === title)]
  const state = { podcastId, positionSeconds: 0, played: false }
  data.seedEpisodeState({ ...state, episodeId: idOf(started.title), positionSeconds: placeIn.started, queueOrder: 1 })
  data.seedEpisodeState({ ...state, episodeId: idOf(startedUnmeasured.title), positionSeconds: placeIn.startedUnmeasured })
  data.seedEpisodeState({ ...state, episodeId: idOf(heard.title), positionSeconds: 1800, played: true })
  data.listInDirectory(rome)
  data.publishPreview(rome.feedUrl, {
    ...rome,
    episodes: all.map((episode) => ({ ...episode, enclosureUrl: `https://media.example.com/${episode.title}.mp3` })),
  })
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await screen.findByRole('list', { name: 'Latest episodes' })
  /** The phone loses its network. What is already listed stays. */
  const goOffline = () => act(() => device.goOffline())
  return { data, native, user, idOf, goOffline }
}

type Running = Awaited<ReturnType<typeof launch>>
type User = Running['user']

const row = (title: string) => {
  const lists = screen.getAllByRole('list').filter((list) => list.matches('.episodes'))
  return within(lists[0]).getByRole('heading', { name: title }).closest('li')!
}

const playButton = (title: string) => within(row(title)).getByRole('button', { name: plays(title) })

/** The length or time left of an episode: its own words under the title, which only the ring's name gives assistive technology. */
function expectLength(title: string, amount: string | null) {
  const button = playButton(title)
  expect(button).toHaveAccessibleName(amount === null ? `Play ${title}` : `Play ${title}, ${amount}`)
  expect(button).toHaveTextContent(/^$/)
  if (amount === null) {
    expect(row(title)).not.toHaveTextContent(/\d (sec|min|hr)\b/)
    return
  }
  const words = within(row(title)).getByText(amount)
  expect(words.closest('[aria-hidden="true"]')).not.toBeNull()
  expect(within(row(title)).getByRole('heading').compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
}

const shareDrawn = (title: string) => heardShare(playButton(title))

const latest = { name: 'Latest', open: async () => {} }
const inProgress = {
  name: 'In Progress',
  open: async (user: User) => {
    await openLibrary(user)
    await user.click(screen.getByRole('tab', { name: 'In Progress' }))
    await screen.findByRole('list', { name: 'In progress' })
  },
}
const page = { name: 'a podcast’s page', open: openExampleShow }
const preview = { name: 'a preview', open: (user: User) => openPreview(user, rome.title) }

/** The lists of episodes in the library, whose rows show what the listener has done with each. */
const libraryLists = [latest, inProgress, page]
const everyList = [...libraryLists, preview]

const notesOf = (title: string) => screen.findByRole('heading', { level: 1, name: title })

describe.each(everyList)('a row in $name', ({ name, open }) => {
  const isPreview = name === preview.name

  it('opens show notes from its title, and plays nothing', async () => {
    const { user, native } = await launch()
    await open(user)

    await user.click(within(row(started.title)).getByRole('button', { name: started.title }))

    await notesOf(started.title)
    expect(await screen.findByText('Notes on it.')).toBeInTheDocument()
    expect(playback(native).loads).toBe(0)
  })

  it('opens show notes from any part of the card that isn’t a control, and plays nothing', async () => {
    const { user, native } = await launch()
    await open(user)

    await user.click(row(started.title))
    await notesOf(started.title)
    await user.click(screen.getByRole('button', { name: /^Back to/ }))
    await user.click(await waitFor(() => within(row(started.title)).getByText('Dec 14')))

    await notesOf(started.title)
    expect(playback(native).loads).toBe(0)
  })

  it('plays only from its play button, from the saved place, and pauses there', async () => {
    const { user, native, data, idOf } = await launch()
    await open(user)

    await user.click(playButton(started.title))

    expect(playback(native)).toMatchObject({ playing: true, position: isPreview ? 0 : placeIn.started })
    expect(native.audio.loaded?.episode?.title).toBe(started.title)
    expect(screen.queryByRole('heading', { level: 1, name: started.title })).not.toBeInTheDocument()
    if (isPreview) expect(data.stateWrites()).toEqual([])
    else expect(data.savedState(idOf(started.title))?.queueOrder ?? null).toBeNull()

    await playTo(native, 1800, HOUR)
    const pause = within(row(started.title)).getByRole('button', { name: pauses(started.title) })
    expect(pause).toHaveAccessibleName(isPreview ? 'Pause Half Heard, 1 hr' : /^Pause Half Heard, (40|30) min left$/)
    await user.click(pause)

    expect(playback(native)).toMatchObject({ playing: false, position: 1800 })
    expect(playButton(started.title)).toBeEnabled()
    if (isPreview) expect(data.stateWrites()).toEqual([])
  })

  it('says under the title, and in its ring’s name, how much there is to hear', async () => {
    const { user } = await launch()
    await open(user)

    if (isPreview) {
      expectLength(started.title, '1 hr')
      expectLength(startedUnmeasured.title, null)
    } else {
      expectLength(started.title, '40 min left')
      expectLength(startedUnmeasured.title, '12 min in')
    }
    if (name === inProgress.name) return
    expectLength(fresh.title, '45 min')
    expectLength(unmeasured.title, null)
    expectLength(heard.title, '30 min')
  })

  it('draws the share heard round its ring, for one started whose length is known', async () => {
    const { user } = await launch()
    await open(user)

    // 20 minutes of an hour.
    expect(shareDrawn(started.title)).toBe(isPreview ? null : 33)
    expect(shareDrawn(startedUnmeasured.title)).toBeNull()
    if (name === inProgress.name) return
    expect(shareDrawn(fresh.title)).toBeNull()
    expect(shareDrawn(unmeasured.title)).toBeNull()
    expect(shareDrawn(heard.title)).toBeNull()
  })

  it('has its date, and its podcast where podcasts mix, above its title', async () => {
    const { user } = await launch()
    await open(user)
    const mixed = name === latest.name || name === inProgress.name

    const line = mixed ? 'The Example Show · Dec 14' : 'Dec 14'
    expect(row(started.title).textContent).toMatch(new RegExp(`^${line}${started.title}`))
    if (name === inProgress.name) return
    expect(within(row(lastYear.title)).getByText('Dec 30, 2025')).toBeInTheDocument()
  })

  it('says when it can’t play offline, and still opens show notes', async () => {
    const { user, native, goOffline } = await launch()
    await open(user)
    goOffline()

    const play = playButton(started.title)
    expect(play).toBeDisabled()
    expect(within(row(started.title)).getByText('Not available offline')).toBeInTheDocument()
    fireEvent.click(play)
    expect(playback(native).loads).toBe(0)

    await user.click(within(row(started.title)).getByRole('button', { name: started.title }))

    await notesOf(started.title)
  })

  it('can still pause what is playing once offline', async () => {
    const { user, native, goOffline } = await launch()
    await open(user)
    await user.click(playButton(started.title))
    goOffline()

    await user.click(within(row(started.title)).getByRole('button', { name: pauses(started.title) }))

    expect(playback(native).playing).toBe(false)
  })

  it('has no “i”', async () => {
    const { user } = await launch()
    await open(user)

    expect(screen.queryByRole('button', { name: /^Show notes for/ })).not.toBeInTheDocument()
  })
})

describe.each(libraryLists)('a library row in $name', ({ name, open }) => {
  it('names its menu for its episode', async () => {
    const { user } = await launch()
    await open(user)

    for (const title of [started.title, startedUnmeasured.title]) {
      await user.click(within(row(title)).getByRole('button', { name: `More actions for ${title}` }))
      expect(screen.getByRole('group', { name: `More actions for ${title}` })).toBeInTheDocument()
    }
  })

  it('opens nothing from its menu but what is chosen there', async () => {
    const { user } = await launch()
    await open(user)

    await openActions(user, row(started.title))
    await user.click(within(row(started.title)).getByRole('group', { name: `More actions for ${started.title}` }))
    expect(screen.queryByRole('heading', { level: 1, name: started.title })).not.toBeInTheDocument()

    await user.click(within(row(started.title)).getByRole('button', { name: 'View show notes' }))
    await notesOf(started.title)
  })

  it('only closes an open menu on a tap elsewhere on a card', async () => {
    const { user } = await launch()
    await open(user)
    await openActions(user, row(started.title))

    await user.click(row(startedUnmeasured.title))

    expect(screen.queryByRole('heading', { level: 1, name: startedUnmeasured.title })).not.toBeInTheDocument()
    expect(within(row(started.title)).getByRole('button', { name: `More actions for ${started.title}` })).toHaveAttribute('aria-expanded', 'false')
    await user.click(row(startedUnmeasured.title))
    await notesOf(startedUnmeasured.title)
  })

  it('shows Queued and Downloaded, and a running or failed download', async () => {
    const app = await launch()
    await open(app.user)
    const inRow = () => within(row(started.title))
    expect(inRow().getByText('Queued')).toBeInTheDocument()

    await startDownload(app, row(started.title))
    await act(async () => app.native.downloads.arrive(started.title, 500, 1000))
    expect(inRow().getByRole('progressbar', { name: 'Download progress' })).toBeInTheDocument()
    expect(inRow().getByText('50%')).toBeInTheDocument()

    await act(async () => app.native.downloads.fail(started.title, 'other'))
    expect(inRow().getByRole('alert')).toHaveTextContent('couldn’t be downloaded')

    await app.user.click(inRow().getByRole('button', { name: 'Try again' }))
    await act(async () => app.native.downloads.finish(started.title))
    expect(inRow().getByText('Downloaded')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: started.title })).not.toBeInTheDocument()
  })

  it('cancels a running download, and leaves the episode playing', async () => {
    const app = await launch()
    await open(app.user)
    await app.user.click(playButton(started.title))
    await startDownload(app, row(started.title))
    await act(async () => app.native.downloads.arrive(started.title, 450, 1000))
    expect(within(row(started.title)).getByText('45%')).toBeInTheDocument()

    await app.user.click(within(row(started.title)).getByRole('button', { name: 'Cancel download' }))

    await waitFor(() => expect(within(row(started.title)).queryByRole('progressbar', { name: 'Download progress' })).not.toBeInTheDocument())
    expect(within(row(started.title)).queryByRole('button', { name: 'Cancel download' })).not.toBeInTheDocument()
    expect(playback(app.native).playing).toBe(true)
    await openActions(app.user, row(started.title))
    expect(within(row(started.title)).getByRole('button', { name: 'Download' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: started.title })).not.toBeInTheDocument()
  })

  it('plays a downloaded episode offline', async () => {
    const app = await launch()
    await open(app.user)
    await download(app, started.title, row(started.title))
    app.goOffline()

    await app.user.click(playButton(started.title))

    expect(playback(app.native)).toMatchObject({ playing: true, position: placeIn.started })
  })

  it.skipIf(name === inProgress.name)('shows Played, and New until it is started', async () => {
    const { user, data } = await launch()
    await open(user)

    expect(within(row(heard.title)).getByText('Played')).toBeInTheDocument()
    await act(async () => void data.ingest(data.podcastIdFor('https://feeds.example.com/show.xml')!, [
      { title: 'Just Out', publishedAt: day(12, 20), durationSeconds: 900 },
    ]))
    expect(await waitFor(() => within(row('Just Out')).getByText('New'))).toBeInTheDocument()
    await chooseAction(user, row('Just Out'), 'Mark played')
    expect(within(row('Just Out')).queryByText('New')).not.toBeInTheDocument()
  })
})

it.each([latest, page])('plays a played episode again from its ring in $name', async ({ open }) => {
  const { user, native } = await launch()
  await open(user)

  await user.click(playButton(heard.title))

  expect(playback(native)).toMatchObject({ playing: true, position: 0 })
  expect(native.audio.loaded?.episode?.title).toBe(heard.title)
})

it('reads the words of each state in order, in a row', async () => {
  const app = await launch()
  expect(row(started.title)).toHaveTextContent('The Example Show · Dec 14Half Heard40 min left · Queued')
  expect(row(heard.title)).toHaveTextContent('The Example Show · Dec 10HeardPlayed · 30 min')

  await download(app, started.title, row(started.title))

  expect(row(started.title)).toHaveTextContent(/Half Heard ?Downloaded ?40 min left · Queued$/)
})

it('goes by the listener’s own time zone for which year it is', async () => {
  const lateOnNewYearsEve = new Date(2025, 11, 31, 23, 30)
  vi.setSystemTime(new Date(2026, 0, 5, 9))
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [
    { title: 'New Year’s Eve', publishedAt: lateOnNewYearsEve.toISOString(), durationSeconds: 60 },
    { title: 'New Year’s Day', publishedAt: new Date(2026, 0, 1, 0, 30).toISOString(), durationSeconds: 60 },
  ])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  render(<App services={fakeIphoneServices({ auth, data, native: new FakeNativeBridge(), device: new FakeDevice() })} />)
  await screen.findByRole('list', { name: 'Latest episodes' })

  expect(within(row('New Year’s Eve')).getByText('Dec 31, 2025')).toBeInTheDocument()
  expect(within(row('New Year’s Day')).getByText('Jan 1')).toBeInTheDocument()

  // The episode's own screen keeps the whole date.
  await userEvent.setup().click(row('New Year’s Day'))
  await notesOf('New Year’s Day')
  expect(screen.getByText('Jan 1, 2026')).toBeInTheDocument()
})
