import { act, fireEvent, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import type { DataApi } from './services'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { loadLength, playback, playTo } from './test/nativePlayback'
import { chooseAction, openActions, openLibrary, plays, saveOn, setIphoneVisibility } from './test/ui'
import { owner, first, show, second, third } from './test/shows'

// The queue: episodes lined up to play one after another, the same on every device.

const feedUrl = 'https://feeds.example.com/show.xml'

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
async function openShowOnIphone(data: DataApi, services = new FakeDevice()) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const container = document.body.appendChild(document.createElement('div'))
  const { unmount } = render(<App services={fakeIphoneServices({ auth, data, native, device: services })} />, { container })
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
      await user.click(within(ui.getByRole('list', { name: 'Episodes' })).getByRole('button', { name: plays(title) }))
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
    /** Chooses an action from the queued episode's menu. */
    choose: (title: string, action: string) => chooseAction(user, device.queueEntry(title), action),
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
    expect(device.ui.getByText('Nothing queued. Add episodes from their menu with Play next or Add to queue.')).toBeInTheDocument()
    expect(device.ui.getByRole('main')).not.toHaveTextContent(/\d episode/)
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

    await device.choose(third.title, 'Move up')
    expect(device.queued()).toEqual([first.title, third.title, second.title])

    await device.choose(first.title, 'Move down')
    expect(device.queued()).toEqual([third.title, first.title, second.title])
  })

  it('offers the same actions for each episode, but not to move the first up or the last down', async () => {
    const { device } = await withThreeQueuedOnIphone()

    const enabled = async (title: string) => {
      await openActions(device.user, device.queueEntry(title))
      const menu = within(device.queueEntry(title)).getByRole('group', { name: `More actions for ${title}` })
      return within(menu).getAllByRole('button').map((item) => [item.textContent, (item as HTMLButtonElement).disabled ? 'disabled' : 'enabled'])
    }
    const item = (up: string, down: string) => [['View show notes', 'enabled'], ['Move up', up], ['Move down', down], ['Remove', 'enabled']]
    expect(await enabled(first.title)).toEqual(item('disabled', 'enabled'))
    expect(await enabled(second.title)).toEqual(item('enabled', 'enabled'))
    expect(await enabled(third.title)).toEqual(item('enabled', 'disabled'))
  })

  it('keeps the order through many moves into the same gap', async () => {
    const { data, device } = await withThreeQueuedOnIphone()
    const last = () => within(device.queueEntries().at(-1)!)
    const moveLastUp = () => chooseAction(device.user, device.queueEntries().at(-1)!, 'Move up')

    // Each move goes between the first episode and the one after it, halving
    // the room there, until there is none and the queue is numbered afresh.
    // These are plain clicks, with the backend answering each save: all that a
    // pointer does with each one takes most of the time, and isn't looked at.
    await moveLastUp()
    for (let i = 0; i < 58; i++) {
      fireEvent.click(last().getByRole('button', { name: /^More actions/ }))
      fireEvent.click(last().getByRole('button', { name: 'Move up' }))
      await act(async () => {})
    }
    await moveLastUp()
    expect(device.queued()).toEqual([first.title, second.title, third.title])
    await moveLastUp()
    expect(device.queued()).toEqual([first.title, third.title, second.title])

    const other = await openShowOnIphone(data.anotherDevice())
    await other.openQueue()
    expect(other.queued()).toEqual([first.title, third.title, second.title])
  }, 20_000) // Many renders: seconds on a busy machine.

  it('removes an episode', async () => {
    const { data, secondId, device } = await withThreeQueuedOnIphone()

    await device.choose(second.title, 'Remove')

    expect(device.queued()).toEqual([first.title, third.title])
    expect(data.savedState(secondId)).toMatchObject({ queueOrder: null })
  })

  it('opens the podcast from the cover without playing or dequeuing', async () => {
    const { device } = await withThreeQueuedOnIphone()
    await device.user.click(within(device.queueEntry(second.title)).getByRole('button', { name: `Open podcast ${show.title}` }))
    expect(await device.ui.findByRole('heading', { name: show.title, level: 1 })).toBeInTheDocument()
    expect(playback(device.native).address).toBeNull()
    await device.user.click(device.ui.getByRole('button', { name: 'Queue' }))
    expect(device.queued()).toEqual([first.title, second.title, third.title])
  })

  it('plays a queued episode when Play is tapped, and takes it off the queue', async () => {
    const { device } = await withThreeQueuedOnIphone()

    await device.user.click(within(device.queueEntry(second.title)).getByRole('button', { name: `Play ${second.title}` }))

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

describe('a queued episode’s row', () => {
  /** An iPhone with these queued, at the queue. The first is started. */
  async function atQueue(episodes: readonly (Omit<typeof first, 'durationSeconds'> & { durationSeconds: number | null })[], podcast: { title: string; artworkUrl: string | null } = show) {
    const data = fakeDataApi()
    const podcastId = data.seedPodcast(feedUrl, podcast)
    const ids = data.ingest(podcastId, [...episodes])
    ids.forEach((episodeId, i) =>
      data.seedEpisodeState({ episodeId, podcastId, positionSeconds: i === 0 ? 600 : 0, played: false, queueOrder: i + 1 }),
    )
    const services = new FakeDevice()
    const device = await openShowOnIphone(data, services)
    await device.openQueue()
    return { ...device, data, podcastId, ids, services }
  }

  const buttons = (row: HTMLElement) => within(row).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)

  it('has its podcast and length, with separate cover, title, play and menu controls', async () => {
    const device = await atQueue([first, second])

    expect(device.queueEntry(first.title)).toHaveTextContent(`${show.title} · 45 min`)
    expect(buttons(device.queueEntry(first.title))).toEqual([`Open podcast ${show.title}`, first.title, `Play ${first.title}`, `More actions for ${first.title}`])
  })

  it.each([
    ['its title', (row: HTMLElement) => within(row).getByRole('button', { name: first.title })],
    ['anywhere else on it', (row: HTMLElement) => within(row).getByText(/45 min/)],
    ['the edge of it', (row: HTMLElement) => row],
  ])('opens show notes when tapped on %s, playing nothing', async (_, target) => {
    const device = await atQueue([first, second])

    await device.user.click(target(device.queueEntry(first.title)))

    expect(await device.ui.findByRole('heading', { name: first.title, level: 1 })).toBeInTheDocument()
    expect(playback(device.native).address).toBeNull()
    await device.user.click(device.ui.getByRole('button', { name: 'Back to Queue' }))
    expect(device.queued()).toEqual([first.title, second.title])
  })

  it('opens show notes from its menu', async () => {
    const device = await atQueue([first, second])

    await device.choose(second.title, 'View show notes')

    expect(await device.ui.findByRole('heading', { name: second.title, level: 1 })).toBeInTheDocument()
  })

  it('does no more than close an open menu when tapped', async () => {
    const device = await atQueue([first, second])
    await openActions(device.user, device.queueEntry(first.title))

    await device.user.click(within(device.queueEntry(first.title)).getByRole('group', { name: `More actions for ${first.title}` }))
    expect(device.queued()).toEqual([first.title, second.title])

    await device.user.click(device.queueEntry(second.title))
    expect(device.queued()).toEqual([first.title, second.title])
    expect(within(device.queueEntry(first.title)).getByRole('button', { name: /^More actions/ })).toHaveAttribute('aria-expanded', 'false')

    await device.user.click(device.queueEntry(second.title))
    expect(await device.ui.findByRole('heading', { name: second.title, level: 1 })).toBeInTheDocument()
  })

  it('plays from the saved place without a picture', async () => {
    const device = await atQueue([first, second], { ...show, artworkUrl: null })

    await device.user.click(within(device.queueEntry(first.title)).getByRole('button', { name: `Play ${first.title}` }))

    expect(playback(device.native)).toMatchObject({ address: first.enclosureUrl, position: 600, playing: true })
    expect(device.queued()).toEqual([second.title])
  })

  it('says offline that it can’t be played, but still opens its show notes and moves', async () => {
    const device = await atQueue([first, second])
    act(() => device.services.goOffline())
    act(() => device.data.goOffline())
    const row = device.queueEntry(first.title)

    expect(within(row).getByText('Not available offline')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: `Play ${first.title}` })).toBeDisabled()

    await device.choose(first.title, 'Move down')
    expect(device.queued()).toEqual([second.title, first.title])
    await device.choose(second.title, 'Remove')
    expect(device.queued()).toEqual([first.title])

    act(() => device.data.goOnline())
    await act(async () => device.services.goOnline())
    await waitFor(() => expect(device.data.savedState(device.ids[1])).toMatchObject({ queueOrder: null }))
    const other = await openShowOnIphone(device.data.anotherDevice())
    await other.openQueue()
    expect(other.queued()).toEqual([first.title])

    act(() => device.services.goOffline())
    await device.user.click(within(device.queueEntry(first.title)).getByRole('button', { name: first.title }))
    expect(await device.ui.findByRole('heading', { name: first.title, level: 1 })).toBeInTheDocument()
  })

  it('says where an episode has moved to, and keeps the focus on its menu', async () => {
    const device = await atQueue([first, second, third])
    const said = (text: string) => device.ui.getAllByRole('status').filter((status) => status.textContent === text)
    const menu = (title: string) => within(device.queueEntry(title)).getByRole('button', { name: `More actions for ${title}` })

    await device.choose(first.title, 'Move down')
    expect(said(`${first.title}, 2 of 3`)).toHaveLength(1)
    expect(menu(first.title)).toHaveFocus()

    await device.choose(first.title, 'Move down')
    expect(said(`${first.title}, 3 of 3`)).toHaveLength(1)
    expect(menu(first.title)).toHaveFocus()

    await device.choose(third.title, 'Move up')
    expect(said(`${third.title}, 1 of 3`)).toHaveLength(1)
    expect(menu(third.title)).toHaveFocus()
  })

  it('leaves the focus on the next episode after a removal, or the one before, or the heading', async () => {
    const device = await atQueue([first, second, third])
    const menu = (title: string) => within(device.queueEntry(title)).getByRole('button', { name: `More actions for ${title}` })

    await device.choose(second.title, 'Remove')
    expect(menu(third.title)).toHaveFocus()
    await device.choose(third.title, 'Remove')
    expect(menu(first.title)).toHaveFocus()
    await device.choose(first.title, 'Remove')
    expect(device.ui.getByRole('heading', { name: 'Queue' })).toHaveFocus()
    expect(device.ui.getByText(/^Nothing queued\./)).toBeInTheDocument()
  })

  it('says at the top how many are queued and how long they are, added before rounding', async () => {
    const device = await atQueue([
      { ...first, durationSeconds: 89 },
      { ...second, durationSeconds: 89 },
      { ...third, durationSeconds: 3600 },
    ])
    expect(device.ui.getByText('3 episodes · 1 hr 3 min')).toBeInTheDocument()

    await device.choose(third.title, 'Remove')
    expect(device.ui.getByText('2 episodes · 3 min')).toBeInTheDocument()
    await device.choose(second.title, 'Remove')
    expect(device.ui.getByText('1 episode · 1 min')).toBeInTheDocument()
  })

  it.each([null, 0])('says only how many are queued if one has no known length (%s)', async (durationSeconds) => {
    const device = await atQueue([first, { ...second, durationSeconds }])

    expect(device.ui.getByText('2 episodes')).toBeInTheDocument()
    expect(device.queueEntry(second.title)).not.toHaveTextContent('sec')
    await device.choose(second.title, 'Remove')
    expect(device.ui.getByText('1 episode · 45 min')).toBeInTheDocument()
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
    await device.choose(second.title, 'Move up')
    expect(titles(device.native.audio.queue)).toEqual([second.title, first.title])
    await device.choose(second.title, 'Remove')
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
    await desktop.choose(second.title, 'Remove')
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
    await desktop.user.click(within(desktop.row(second.title)).getByRole('button', { name: plays(second.title) }))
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
    await desktop.choose(first.title, 'Remove')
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
