import { act, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import type { DataApi } from './services'
import { FakeAudio, fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge, fakeWebServices } from './test/fakes'
import { loadLength, playback, playTo } from './test/nativePlayback'
import { chooseAction, openLibrary, saveOn, setIphoneVisibility } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const feedUrl = 'https://feeds.example.com/show.xml'
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}
const second = {
  title: 'Episode 2: The Sequel',
  publishedAt: '2026-11-10T08:00:00.000Z',
  durationSeconds: 3723,
  enclosureUrl: 'https://media.example.com/show/ep2.mp3',
}
const third = {
  title: 'Episode 3: The Finale',
  publishedAt: '2026-11-12T08:00:00.000Z',
  durationSeconds: 7200,
  enclosureUrl: 'https://media.example.com/show/ep3.mp3',
}

/** A backend holding one show with two episodes. */
function backendWithShow() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast(feedUrl, show)
  const [firstId, secondId] = data.ingest(podcastId, [first, second])
  return { data, podcastId, firstId, secondId }
}

/**
 * Opens TinCan signed in on a device, at the show's page. Each device gets its
 * own audio element and its own part of the page, so two can be open at once.
 */
async function openShowOn(data: DataApi) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const audio = new FakeAudio()
  const container = document.body.appendChild(document.createElement('div'))
  render(<App services={fakeWebServices({ auth, data, audio })} />, { container })
  return { audio, ...(await atShow(container)) }
}

/** Opens TinCan signed in on an iPhone, at the show's page, over the stand-in native bridge. */
async function openShowOnIphone(data: DataApi) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const container = document.body.appendChild(document.createElement('div'))
  render(<App services={fakeIphoneServices({ auth, data, native })} />, { container })
  return { native, ...(await atShow(container)) }
}

/** Opens the show's page from the library, in the app open in `container`, and gives what is on screen there. */
async function atShow(container: HTMLElement) {
  const ui = within(container)
  const user = userEvent.setup()
  await openLibrary(user, ui)
  await user.click(await ui.findByRole('button', { name: /The Example Show/ }))
  await ui.findByRole('list', { name: 'Episodes' })

  return {
    user,
    ui,
    /** The episode's entry in the show's list. */
    row(title: string) {
      const items = within(ui.getByRole('list', { name: 'Episodes' })).getAllByRole('listitem')
      const item = items.find((li) => within(li).queryByRole('heading', { name: title }))
      if (!item) throw new Error(`No episode "${title}" in the list`)
      return item
    },
    /** Taps the episode in the show's list. */
    async tap(title: string) {
      await user.click(within(ui.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: title }))
    },
    miniPlayer: () => ui.getByRole('region', { name: 'Mini player' }),
  }
}

/** Sets the date, leaving timers real. Undone after each test. */
function setToday(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.parse(iso))
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

describe('resuming', () => {
  it('opens a part-played episode at the saved position', async () => {
    const { data, podcastId, firstId } = backendWithShow()
    data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 600, played: false })
    const device = await openShowOnIphone(data)

    await device.tap(first.title)

    expect(playback(device.native)).toMatchObject({ address: first.enclosureUrl, position: 600, playing: true })
    await loadLength(device.native, 2712)
    expect(playback(device.native).position).toBe(600)
    await device.user.click(within(device.miniPlayer()).getByRole('button', { name: new RegExp(first.title) }))
    expect(device.ui.getByRole('slider', { name: 'Seek' })).toHaveValue('600')
    expect(device.ui.getByText('10:00')).toBeInTheDocument()
  })

  it('keeps the saved position on a browser that ignores a seek before the file has loaded', async () => {
    const { data, podcastId, firstId } = backendWithShow()
    data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 600, played: false })
    const device = await openShowOn(data)
    device.audio.ignoreEarlySeeks()

    await device.tap(first.title)
    await device.user.click(within(device.miniPlayer()).getByRole('button', { name: 'Pause' }))

    expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 600 })
    act(() => device.audio.loadMetadata(2712))
    expect(device.audio.currentTime).toBe(600)
  })

  it('starts a played episode from the beginning', async () => {
    const { data, podcastId, firstId } = backendWithShow()
    data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 2700, played: true })
    const device = await openShowOnIphone(data)

    await device.tap(first.title)

    expect(playback(device.native)).toMatchObject({ position: 0, playing: true })
  })
})

describe('following the listener between devices', () => {
  it('opens an episode on one device where another left it', async () => {
    const { data } = backendWithShow()
    const phone = await openShowOnIphone(data)
    const desktop = await openShowOnIphone(data.anotherDevice())
    await desktop.tap(first.title)
    await playTo(desktop.native, 1500)
    await desktop.user.click(within(desktop.miniPlayer()).getByRole('button', { name: 'Pause' }))

    await phone.tap(first.title)

    expect(playback(phone.native).position).toBe(1500)
  })

  it('catches up with what another device saved while the app was in the background', async () => {
    const { data, podcastId, firstId } = backendWithShow()
    const phone = await openShowOnIphone(data)
    await setIphoneVisibility(phone, 'hidden')
    data.sleep()
    // Played there to 25:00, and paused.
    await saveOn(data.anotherDevice(), firstId, podcastId, { positionSeconds: 1500 })

    data.wake()
    await setIphoneVisibility(phone, 'visible')

    expect(await within(phone.row(first.title)).findByText('20 min left')).toBeInTheDocument()
    await phone.tap(first.title)
    expect(playback(phone.native).position).toBe(1500)
  })

  it('keeps an episode marked played on another device played when this one saves its position', async () => {
    const { data, podcastId, firstId } = backendWithShow()
    const phone = await openShowOnIphone(data)
    await phone.tap(first.title)
    await playTo(phone.native, 600, 2700)
    data.sleep()
    await saveOn(data.anotherDevice(), firstId, podcastId, { played: true })

    await phone.user.click(within(phone.miniPlayer()).getByRole('button', { name: 'Pause' }))

    expect(data.stateWrites()).toContainEqual(expect.objectContaining({ positionSeconds: 600 }))
    // The place is stamped when playback reached it, before the Mark played, so it loses whole (accepted by the owner, 2026-12-07).
    expect(data.savedState(firstId)).toMatchObject({ positionSeconds: 0, played: true })
  })

  it('moves an episode left paused on to where another device got to', async () => {
    const { data } = backendWithShow()
    const phone = await openShowOnIphone(data)
    await phone.tap(first.title)
    await playTo(phone.native, 600)
    await phone.user.click(within(phone.miniPlayer()).getByRole('button', { name: 'Pause' }))
    await setIphoneVisibility(phone, 'hidden')
    data.sleep()
    const desktop = await openShowOnIphone(data.anotherDevice())
    await desktop.tap(first.title)
    expect(playback(desktop.native).position).toBe(600)
    await playTo(desktop.native, 1500)
    await desktop.user.click(within(desktop.miniPlayer()).getByRole('button', { name: 'Pause' }))

    data.wake()
    await setIphoneVisibility(phone, 'visible')
    await within(phone.row(first.title)).findByText('20 min left')
    await phone.user.click(within(phone.miniPlayer()).getByRole('button', { name: 'Play' }))

    expect(playback(phone.native)).toMatchObject({ position: 1500, playing: true })
  })
})

describe('played state', () => {
  it('lets the listener mark an episode played, and unplayed again', async () => {
    setToday('2026-11-11T09:00:00.000Z')
    const { data, podcastId, secondId } = backendWithShow()
    data.seedEpisodeState({ episodeId: secondId, podcastId, positionSeconds: 900, played: false })
    const device = await openShowOnIphone(data)

    await chooseAction(device.user, device.row(second.title), 'Mark played')

    expect(within(device.row(second.title)).getByText('Played')).toBeInTheDocument()
    expect(data.savedState(secondId)).toMatchObject({ played: true })

    await chooseAction(device.user, device.row(second.title), 'Mark unplayed')

    expect(within(device.row(second.title)).getByText('New')).toBeInTheDocument()
    expect(within(device.row(second.title)).queryByText('Played')).not.toBeInTheDocument()
    expect(data.savedState(secondId)).toMatchObject({ positionSeconds: 0, played: false })
  })

  it('keeps showing a change whose save failed', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)
    data.failNextRequest()

    await chooseAction(device.user, device.row(first.title), 'Mark played')
    await act(async () => {})

    expect(within(device.row(first.title)).getByText('Played')).toBeInTheDocument()
  })

  it('shows which episodes are played, how far through part-played ones are, and which are new', async () => {
    setToday('2026-11-14T09:00:00.000Z')
    const { data, podcastId, firstId, secondId } = backendWithShow()
    data.ingest(podcastId, [third])
    data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 900, played: false })
    data.seedEpisodeState({ episodeId: secondId, podcastId, positionSeconds: 3723, played: true })
    const device = await openShowOnIphone(data)

    const partPlayed = device.row(first.title)
    expect(within(partPlayed).getByRole('progressbar', { name: 'Listened' })).toHaveAttribute('value', '900')
    expect(within(partPlayed).getByRole('progressbar', { name: 'Listened' })).toHaveAttribute('max', '2700')
    expect(partPlayed).toHaveTextContent('30 min left')
    expect(within(device.row(second.title)).getByText('Played')).toBeInTheDocument()
    expect(within(device.row(second.title)).queryByRole('progressbar')).not.toBeInTheDocument()
    expect(within(device.row(third.title)).getByText('New')).toBeInTheDocument()
    expect(within(device.row(third.title)).queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('calls only the podcast’s most recent episode new', async () => {
    setToday('2026-11-13T07:00:00.000Z')
    const { data, podcastId } = backendWithShow()
    data.ingest(podcastId, [third, { ...third, title: 'Undated', publishedAt: null }])
    const device = await openShowOnIphone(data)

    expect(within(device.row(third.title)).getByText('New')).toBeInTheDocument()
    // Out under three days ago too, and never started, but not the latest: neither new nor played.
    expect(within(device.row(second.title)).queryByText('New')).not.toBeInTheDocument()
    expect(within(device.row(second.title)).queryByText('Played')).not.toBeInTheDocument()
    expect(device.row(second.title)).toHaveTextContent('1 hr 2 min')
    expect(within(device.row('Undated')).queryByText('New')).not.toBeInTheDocument()
  })

  it('calls an episode new only for three days after it came out', async () => {
    setToday('2026-11-13T09:00:00.000Z')
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)

    // The latest, out three days and an hour ago and never started: neither new nor played.
    expect(within(device.row(second.title)).queryByText('New')).not.toBeInTheDocument()
    expect(within(device.row(second.title)).queryByText('Played')).not.toBeInTheDocument()
    expect(within(device.row(first.title)).queryByText('New')).not.toBeInTheDocument()
  })

  it('stops calling an episode new once it is played, without calling the one before it new', async () => {
    setToday('2026-11-13T07:00:00.000Z')
    const { data, podcastId } = backendWithShow()
    data.ingest(podcastId, [third])
    const device = await openShowOnIphone(data)
    expect(within(device.row(third.title)).getByText('New')).toBeInTheDocument()

    await chooseAction(device.user, device.row(third.title), 'Mark played')

    expect(within(device.row(third.title)).queryByText('New')).not.toBeInTheDocument()
    expect(within(device.row(second.title)).queryByText('New')).not.toBeInTheDocument()
  })

  it('does not call an episode new once it is started', async () => {
    setToday('2026-11-13T07:00:00.000Z')
    const { data, podcastId } = backendWithShow()
    const [thirdId] = data.ingest(podcastId, [third])
    data.seedEpisodeState({ episodeId: thirdId, podcastId, positionSeconds: 60, played: false })
    const device = await openShowOnIphone(data)

    expect(within(device.row(third.title)).queryByText('New')).not.toBeInTheDocument()
    expect(within(device.row(second.title)).queryByText('New')).not.toBeInTheDocument()
  })

  it('filters the list to unplayed episodes', async () => {
    const { data, podcastId, firstId, secondId } = backendWithShow()
    data.ingest(podcastId, [third])
    data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 900, played: false })
    data.seedEpisodeState({ episodeId: secondId, podcastId, positionSeconds: 3723, played: true })
    const device = await openShowOnIphone(data)
    const titles = () =>
      within(device.ui.getByRole('list', { name: 'Episodes' }))
        .getAllByRole('heading')
        .map((heading) => heading.textContent)

    await device.user.click(device.ui.getByRole('checkbox', { name: 'Unplayed only' }))

    expect(titles()).toEqual([third.title, first.title])

    await chooseAction(device.user, device.row(third.title), 'Mark played')
    expect(titles()).toEqual([first.title])

    await device.user.click(device.ui.getByRole('checkbox', { name: 'Unplayed only' }))
    expect(titles()).toEqual([third.title, second.title, first.title])
  })

  it('says so when every episode has been played', async () => {
    const { data, podcastId, firstId, secondId } = backendWithShow()
    data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 2700, played: true })
    data.seedEpisodeState({ episodeId: secondId, podcastId, positionSeconds: 3723, played: true })
    const device = await openShowOnIphone(data)

    await device.user.click(device.ui.getByRole('checkbox', { name: 'Unplayed only' }))

    expect(device.ui.getByText('No unplayed episodes.')).toBeInTheDocument()
  })
})
