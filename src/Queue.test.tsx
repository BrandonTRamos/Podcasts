import { act, fireEvent, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import type { DataApi } from './services'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { loadLength, playback, playTo } from './test/nativePlayback'
import { chooseAction, openLibrary, saveOn, setIphoneVisibility } from './test/ui'

// The queue: episodes lined up to play one after another, the same on every device.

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

/** A backend holding one show with three episodes. */
function backendWithShow() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast(feedUrl, show)
  const [firstId, secondId, thirdId] = data.ingest(podcastId, [first, second, third])
  return { data, podcastId, firstId, secondId, thirdId }
}

/** What the player needs of an episode in the feed to play and show it. */
const playable = ({ title, enclosureUrl, durationSeconds }: typeof first) => ({ title, enclosureUrl, durationSeconds })

/**
 * Opens TinCan signed in on an iPhone, at the show's page, over the stand-in
 * native bridge. Each gets its own part of the page, so another device can be
 * open beside it.
 */
async function openShowOnIphone(data: DataApi) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const container = document.body.appendChild(document.createElement('div'))
  const { unmount } = render(<App services={fakeIphoneServices({ auth, data, native })} />, { container })
  return { native, unmount, ...(await atShow(container)) }
}

/** Opens the show's page from the library, in the app open in `container`, and gives what is on screen there. */
async function atShow(container: HTMLElement) {
  const ui = within(container)
  const user = userEvent.setup()
  await openLibrary(user, ui)
  await user.click(await ui.findByRole('button', { name: /The Example Show/ }))
  await ui.findByRole('list', { name: 'Episodes' })

  const device = {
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
    async addToQueue(title: string) {
      await chooseAction(user, device.row(title), 'Add to queue')
    },
    async playNext(title: string) {
      await chooseAction(user, device.row(title), 'Play next')
    },
    /** Goes from the show's page to the queue. */
    async openQueue() {
      await user.click(ui.getByRole('button', { name: 'Queue' }))
      await ui.findByRole('heading', { name: 'Queue' })
    },
    /** The titles in the queue, in order, as the queue screen shows them. */
    queued() {
      const list = ui.queryByRole('list', { name: 'Queued episodes' })
      if (!list) return []
      return within(list)
        .getAllByRole('listitem')
        .map((item) => within(item).getByRole('heading').textContent)
    },
    queueEntries: () => within(ui.getByRole('list', { name: 'Queued episodes' })).getAllByRole('listitem'),
    queueEntry(title: string) {
      const item = device.queueEntries().find((li) => within(li).queryByRole('heading', { name: title }))
      if (!item) throw new Error(`No episode "${title}" in the queue`)
      return item
    },
    miniPlayer: () => ui.getByRole('region', { name: 'Mini player' }),
  }
  return device
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('lining up episodes', () => {
  it('starts with nothing queued', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)

    await device.openQueue()

    expect(device.queued()).toEqual([])
    expect(device.ui.getByText('Nothing queued.')).toBeInTheDocument()
  })

  it('adds episodes to the end of the queue', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)

    await device.addToQueue(second.title)
    await device.addToQueue(first.title)
    await device.openQueue()

    expect(device.queued()).toEqual([second.title, first.title])
    expect(device.queueEntry(second.title)).toHaveTextContent(show.title)
  })

  it('moves an episode already queued rather than queueing it twice', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)

    await device.addToQueue(first.title)
    await device.addToQueue(second.title)
    await device.addToQueue(first.title)
    await device.openQueue()

    expect(device.queued()).toEqual([second.title, first.title])
  })

  it('shows which episodes in the show are queued', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)

    await device.addToQueue(first.title)

    expect(within(device.row(first.title)).getByText('Queued')).toBeInTheDocument()
    expect(within(device.row(second.title)).queryByText('Queued')).not.toBeInTheDocument()
  })
})

describe('editing the queue', () => {
  /** The show's three episodes queued in order, on an iPhone, at the queue. */
  async function withThreeQueuedOnIphone() {
    const backend = backendWithShow()
    const device = await openShowOnIphone(backend.data)
    await device.addToQueue(first.title)
    await device.addToQueue(second.title)
    await device.addToQueue(third.title)
    await device.openQueue()
    return { ...backend, device }
  }

  it('moves an episode up and down', async () => {
    const { device } = await withThreeQueuedOnIphone()

    await device.user.click(within(device.queueEntry(third.title)).getByRole('button', { name: 'Move up' }))
    expect(device.queued()).toEqual([first.title, third.title, second.title])

    await device.user.click(within(device.queueEntry(first.title)).getByRole('button', { name: 'Move down' }))
    expect(device.queued()).toEqual([third.title, first.title, second.title])
  })

  it('cannot move the first episode up or the last one down', async () => {
    const { device } = await withThreeQueuedOnIphone()

    expect(within(device.queueEntry(first.title)).getByRole('button', { name: 'Move up' })).toBeDisabled()
    expect(within(device.queueEntry(third.title)).getByRole('button', { name: 'Move down' })).toBeDisabled()
  })

  it('keeps the order through many moves into the same gap', async () => {
    const { data, device } = await withThreeQueuedOnIphone()
    const moveUp = () => within(device.queueEntries().at(-1)!).getByRole('button', { name: 'Move up' })
    const moveLastUp = () => device.user.click(moveUp())

    // Each move goes between the first episode and the one after it, halving
    // the room there, until there is none and the queue is numbered afresh.
    // These are plain clicks, with the backend answering each save: all that a
    // pointer does with each one takes most of the time, and isn't looked at.
    await moveLastUp()
    for (let i = 0; i < 58; i++) {
      fireEvent.click(moveUp())
      await act(async () => {})
    }
    await moveLastUp()
    expect(device.queued()).toEqual([first.title, second.title, third.title])
    await moveLastUp()
    expect(device.queued()).toEqual([first.title, third.title, second.title])

    const other = await openShowOnIphone(data.anotherDevice())
    await other.openQueue()
    expect(other.queued()).toEqual([first.title, third.title, second.title])
  })

  it('removes an episode', async () => {
    const { data, secondId, device } = await withThreeQueuedOnIphone()

    await device.user.click(within(device.queueEntry(second.title)).getByRole('button', { name: 'Remove' }))

    expect(device.queued()).toEqual([first.title, third.title])
    expect(data.savedState(secondId)).toMatchObject({ queueOrder: null })
  })

  it('plays a queued episode when it is tapped, and takes it off the queue', async () => {
    const { device } = await withThreeQueuedOnIphone()

    await device.user.click(within(device.queueEntry(second.title)).getByRole('button', { name: second.title }))

    expect(playback(device.native)).toMatchObject({ address: second.enclosureUrl, playing: true })
    expect(device.queued()).toEqual([first.title, third.title])
  })

  it('takes an episode off the queue when it is played from the show', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)
    await device.addToQueue(first.title)
    await device.addToQueue(second.title)

    await device.tap(first.title)
    await device.openQueue()

    expect(device.queued()).toEqual([second.title])
  })
})

describe('carrying on to the next episode', () => {
  it('moves past the episode that just ended if it was queued too', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)
    await device.tap(first.title)
    await device.addToQueue(first.title)
    await device.addToQueue(second.title)
    await loadLength(device.native, 2712)

    // Native code moves on through the queue it was last given.
    await act(async () => device.native.audio.playToEnd())

    expect(playback(device.native).address).toBe(second.enclosureUrl)
    await device.openQueue()
    expect(device.queued()).toEqual([])
  })
})

describe('telling the player the upcoming queue', () => {
  const titles = (upcoming: readonly { episode: { title: string } }[] | undefined) => upcoming?.map(({ episode }) => episode.title)

  it('tells it as episodes are added, reordered and removed', async () => {
    const { data } = backendWithShow()
    const device = await openShowOnIphone(data)
    expect(titles(device.native.audio.queue)).toEqual([])

    await device.addToQueue(first.title)
    expect(titles(device.native.audio.queue)).toEqual([first.title])
    await device.addToQueue(second.title)
    expect(titles(device.native.audio.queue)).toEqual([first.title, second.title])

    await device.openQueue()
    await device.user.click(within(device.queueEntry(second.title)).getByRole('button', { name: 'Move up' }))
    expect(titles(device.native.audio.queue)).toEqual([second.title, first.title])
    await device.user.click(within(device.queueEntry(second.title)).getByRole('button', { name: 'Remove' }))
    expect(titles(device.native.audio.queue)).toEqual([first.title])
  })

  it('tells it of changes made on another device', async () => {
    const { data } = backendWithShow()
    const phone = await openShowOnIphone(data)
    const desktop = await openShowOnIphone(data.anotherDevice())

    await desktop.addToQueue(first.title)
    await desktop.playNext(second.title)
    await act(async () => {})
    expect(titles(phone.native.audio.queue)).toEqual([second.title, first.title])

    await desktop.openQueue()
    await desktop.user.click(within(desktop.queueEntry(second.title)).getByRole('button', { name: 'Remove' }))
    await act(async () => {})
    expect(titles(phone.native.audio.queue)).toEqual([first.title])
  })

  it('gives all it takes to play each episode', async () => {
    const { data, podcastId, firstId, secondId } = backendWithShow()
    data.seedEpisodeState({ episodeId: secondId, podcastId, positionSeconds: 1200, played: false, queueOrder: 1 })
    data.seedEpisodeState({ episodeId: firstId, podcastId, positionSeconds: 2700, played: true, queueOrder: 2 })

    const device = await openShowOnIphone(data)

    const details = { podcastId, podcastTitle: show.title, artworkUrl: show.artworkUrl }
    expect(device.native.audio.queue).toEqual([
      { episode: { id: secondId, ...details, ...playable(second) }, position: 1200, localCopy: null },
      { episode: { id: firstId, ...details, ...playable(first) }, position: 0, localCopy: null },
    ])
  })

  it('tells it when where an episode starts from changes, here or on another device', async () => {
    const { data } = backendWithShow()
    const phone = await openShowOnIphone(data)
    const told = () => phone.native.audio.queue
    await phone.tap(first.title)
    await phone.addToQueue(second.title)
    await phone.addToQueue(first.title)
    expect(told()).toMatchObject([{ position: 0 }, { position: 0 }])

    await playTo(phone.native, 600)
    await phone.user.click(within(phone.miniPlayer()).getByRole('button', { name: 'Pause' }))
    expect(told()).toMatchObject([{ position: 0 }, { position: 600 }])

    // Played a little there, then moved to the end of the queue.
    const desktop = await openShowOnIphone(data.anotherDevice())
    await desktop.user.click(within(desktop.row(second.title)).getByRole('button', { name: second.title }))
    await playTo(desktop.native, 90)
    await desktop.user.click(within(desktop.miniPlayer()).getByRole('button', { name: 'Pause' }))
    await desktop.addToQueue(second.title)
    await act(async () => {})
    expect(titles(told())).toEqual([first.title, second.title])
    expect(told()).toMatchObject([{ position: 600 }, { position: 90 }])
  })
})

describe('the same queue on every device', () => {
  it('shows the queue on a second device as it was left on the first', async () => {
    const { data } = backendWithShow()
    const phone = await openShowOnIphone(data)
    await phone.addToQueue(first.title)
    await phone.addToQueue(second.title)
    await phone.playNext(third.title)

    const desktop = await openShowOnIphone(data.anotherDevice())
    await desktop.openQueue()

    expect(desktop.queued()).toEqual([third.title, first.title, second.title])
  })

  it('shows changes made on another device while both are open', async () => {
    const { data } = backendWithShow()
    const phone = await openShowOnIphone(data)
    await phone.openQueue()
    const desktop = await openShowOnIphone(data.anotherDevice())

    await desktop.addToQueue(first.title)
    await desktop.addToQueue(second.title)
    await act(async () => {})
    expect(phone.queued()).toEqual([first.title, second.title])

    await desktop.openQueue()
    await desktop.user.click(within(desktop.queueEntry(first.title)).getByRole('button', { name: 'Remove' }))
    await act(async () => {})
    expect(phone.queued()).toEqual([second.title])
  })

  it('catches up with changes made elsewhere while the app was in the background', async () => {
    const { data, podcastId, firstId, secondId, thirdId } = backendWithShow()
    const phone = await openShowOnIphone(data)
    await phone.addToQueue(first.title)
    await phone.addToQueue(second.title)
    await phone.openQueue()
    await setIphoneVisibility(phone, 'hidden')
    data.sleep()
    await saveOn(data.anotherDevice(), firstId, podcastId, { queueOrder: null })
    await saveOn(data.anotherDevice(), thirdId, podcastId, { queueOrder: data.savedState(secondId)!.queueOrder! + 1 })

    data.wake()
    await setIphoneVisibility(phone, 'visible')
    await act(async () => {})

    expect(phone.queued()).toEqual([second.title, third.title])
  })

  it('plays on into an episode queued on another device', async () => {
    const { data } = backendWithShow()
    const phone = await openShowOnIphone(data)
    await phone.tap(first.title)
    await loadLength(phone.native, 2712)
    const desktop = await openShowOnIphone(data.anotherDevice())
    await desktop.addToQueue(third.title)
    await act(async () => {})

    // Native code moves on through the queue it was last given.
    await act(async () => phone.native.audio.playToEnd())

    expect(playback(phone.native)).toMatchObject({ address: third.enclosureUrl, playing: true })
  })
})
