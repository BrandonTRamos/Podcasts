import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { LONG_PRESS_MS } from './longPress'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { playback } from './test/nativePlayback'
import { first, owner, second, show, third } from './test/shows'
import { down, move, swipe, up } from './test/swipe'
import { actionNames, chooseAction, closeSheet, episodeRow, findSheet, openActions, openExampleShow, openShowNotes, tapOutside } from './test/ui'

// An episode's menu in a sheet at the foot of the screen.

afterEach(() => {
  vi.useRealTimers()
})

async function launch({ eligible = false, removal = 'queued' as 'queued' | 'unavailable' } = {}) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [firstId, secondId, thirdId] = data.ingest(podcastId, [first, second, third])
  data.seedEpisodeState({ podcastId, episodeId: secondId, positionSeconds: 723, played: false })
  data.seedEpisodeState({ podcastId, episodeId: thirdId, positionSeconds: 0, played: false, queueOrder: 1 })
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const requested: string[] = []
  const jobs = new Map<string, 'queued'>()
  render(
    <App
      services={fakeIphoneServices({
        auth: eligible ? { ...auth, refreshPreparedAccess: async () => true } : auth,
        data: {
          ...data,
          preparedEpisodes: async () => new Map(),
          adRemovalJobs: async () => ({ active: true, jobs: new Map(jobs) }),
          async requestAdRemoval(id) {
            requested.push(id)
            if (removal === 'queued') jobs.set(id, 'queued')
            return removal
          },
        },
        native,
        device,
      })}
    />,
  )
  const user = userEvent.setup()
  await screen.findByRole('list', { name: 'Latest episodes' })
  return { data, native, user, device, requested, firstId, secondId }
}

type User = Awaited<ReturnType<typeof launch>>['user']

const row = (title: string) =>
  within(screen.getByRole('list', { name: 'Latest episodes' })).getByRole('heading', { name: title }).closest('li')!
const menuButton = (title: string) => screen.getByRole('button', { name: `More actions for ${title}` })
const sheet = (title = first.title) => screen.getByRole('dialog', { name: title })
const action = (name: string, title = first.title) => within(sheet(title)).getByRole('button', { name })
const groups = (title = first.title) => within(sheet(title)).getAllByRole('group').map(actionNames)

const at = { button: 0, clientX: 100, clientY: 100 }

/** Touches and holds `target`, and keeps holding. */
function holdDown(target: Element) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fireEvent.pointerDown(target, at)
  act(() => void vi.advanceTimersByTime(LONG_PRESS_MS))
  vi.useRealTimers()
}

/** Lifts the finger that held, over `target`, where the click that follows lands. */
function release(target: Element) {
  fireEvent.pointerUp(target, at)
  fireEvent.click(target, at)
}

async function openPage(user: User, title: string) {
  await openShowNotes(user, row(title))
  await screen.findByRole('heading', { level: 1, name: title })
}

describe('opening an episode’s sheet', () => {
  it('names the episode in a modal sheet from the row’s menu button', async () => {
    const { user } = await launch()
    expect(findSheet()).toBeNull()

    await openActions(user, row(first.title))

    expect(sheet()).toHaveAttribute('aria-modal', 'true')
    expect(within(sheet()).getByRole('heading', { name: first.title })).toBeInTheDocument()
  })

  it('opens by touching and holding the row', async () => {
    await launch()
    holdDown(row(first.title))
    release(row(first.title))
    expect(sheet()).toBeInTheDocument()
  })

  it('opens from the button on the episode’s page', async () => {
    const { user } = await launch()
    await openPage(user, first.title)
    await user.click(menuButton(first.title))
    expect(sheet()).toBeInTheDocument()
  })
})

describe('the head of the sheet', () => {
  it.each([
    ['its length', first.title, 'The Example Show · 45 min'],
    ['the time left once started', second.title, 'The Example Show · 50 min left'],
  ])('shows the cover, the show and %s, and Close', async (_, title, detail) => {
    const { user } = await launch()
    await openActions(user, row(title))

    expect(sheet(title).querySelector('img')).toHaveAttribute('src', show.artworkUrl)
    expect(within(sheet(title)).getByText(detail)).toBeInTheDocument()
    expect(sheet(title)).toHaveAccessibleDescription(detail)
    expect(action('Close', title)).toBeInTheDocument()
  })

  it('names the show on the show’s own page and on the episode’s', async () => {
    const { user } = await launch()
    await openExampleShow(user)
    await openActions(user, episodeRow(second.title))
    expect(sheet(second.title)).toHaveAccessibleDescription('The Example Show · 50 min left')
    await closeSheet(user)

    await openShowNotes(user, episodeRow(second.title))
    await user.click(await screen.findByRole('button', { name: `More actions for ${second.title}` }))
    expect(sheet(second.title)).toHaveAccessibleDescription('The Example Show · 50 min left')
  })
})

const closings: [string, (user: User) => Promise<unknown>][] = [
  ['Close', (user) => user.click(action('Close'))],
  ['Escape', (user) => user.keyboard('{Escape}')],
  ['a tap outside', (user) => tapOutside(user, sheet())],
  ['pulling it down', () => swipe(action('Mark played'), 0, 160)],
]

describe('closing the sheet', () => {
  it.each(closings)('%s closes it, does nothing else and gives the focus back', async (_, close) => {
    const { user, data, firstId } = await launch()
    await openActions(user, row(first.title))

    await close(user)

    expect(findSheet()).toBeNull()
    expect(menuButton(first.title)).toHaveFocus()
    expect(row(first.title)).toBeInTheDocument()
    expect(data.savedState(firstId)).toBeUndefined()
  })

  it('gives the focus to the row’s menu button after a hold', async () => {
    const { user } = await launch()
    holdDown(row(first.title))
    release(row(first.title))
    await user.keyboard('{Escape}')
    expect(menuButton(first.title)).toHaveFocus()
  })

  it('stays open on a tap inside, a short pull, a push up or an interrupted pull', async () => {
    const { user } = await launch()
    await openActions(user, row(first.title))
    const title = within(sheet()).getByRole('heading')

    await user.click(title)
    await swipe(title, 0, 40)
    await swipe(title, 0, -160)
    await swipe(title, 160, 20)
    down(title)
    move(title, 0, 160)
    fireEvent.touchCancel(title)

    expect(sheet()).toBeInTheDocument()
  })

  it('scrolls back up when scrolled down, and pulls down only from its top', async () => {
    const { user } = await launch()
    await openActions(user, row(first.title))
    // What scrolls in the sheet, found from an action in it.
    const scroller = action('Mark played').parentElement!.parentElement!.parentElement!
    scroller.scrollTop = 120

    down(action('Mark played'))
    expect(move(action('Mark played'), 0, 160)).toBe(true)
    await up(action('Mark played'), 0, 160)
    expect(sheet()).toBeInTheDocument()

    scroller.scrollTop = 0
    down(action('Mark played'))
    expect(move(action('Mark played'), 0, 160)).toBe(false)
    await up(action('Mark played'), 0, 160)
    expect(findSheet()).toBeNull()
  })
})

describe('focus in the sheet', () => {
  it('moves inside and stays there in both directions', async () => {
    const { user } = await launch()
    await openActions(user, row(first.title))
    expect(sheet()).toContainElement(document.activeElement as HTMLElement)

    const buttons = within(sheet()).getAllByRole('button')
    const seen = new Set<Element | null>()
    for (let i = 0; i <= buttons.length; i++) {
      await user.tab()
      expect(sheet()).toContainElement(document.activeElement as HTMLElement)
      seen.add(document.activeElement)
    }
    expect(seen).toEqual(new Set(buttons))
    for (let i = 0; i <= buttons.length; i++) {
      await user.tab({ shift: true })
      expect(sheet()).toContainElement(document.activeElement as HTMLElement)
    }
  })

  it('goes back to what opened it after an action', async () => {
    const { user } = await launch()
    await chooseAction(user, row(first.title), 'Add to queue')
    expect(menuButton(first.title)).toHaveFocus()
  })
})

describe('letting go of a hold', () => {
  it.each(['Play next', 'Mark played', 'Play from here', 'Close'])('chooses nothing over %s', async (name) => {
    const { data, native, firstId } = await launch()
    holdDown(row(first.title))

    release(action(name))

    expect(sheet()).toBeInTheDocument()
    await act(async () => {})
    expect(data.savedState(firstId)).toBeUndefined()
    expect(playback(native).loads).toBe(0)
  })

  it('leaves the sheet open over the screen outside it', async () => {
    await launch()
    holdDown(row(first.title))
    release(sheet().parentElement!)
    expect(sheet()).toBeInTheDocument()
  })
})

describe('the actions in the sheet', () => {
  it('puts the everyday actions first and leaves out an empty group', async () => {
    const { user } = await launch()
    await openActions(user, row(first.title))

    expect(groups()).toEqual([['Play next', 'Add to queue', 'Download'], ['Mark played', 'Play from here']])
    expect(action('Play from here')).toHaveAccessibleDescription('Then every later episode in order')
    expect(within(sheet()).queryByRole('button', { name: 'View show notes' })).toBeNull()
  })

  it('gathers the ad actions in a second group, each explained', async () => {
    const { user } = await launch({ eligible: true })
    await openActions(user, row(first.title))

    await waitFor(() => expect(groups()[2]).toEqual(['Remove ads', 'Play Original']))
    expect(action('Remove ads')).toHaveAccessibleDescription('Prepares an ad-free copy')
    expect(action('Play Original')).toHaveAccessibleDescription('Publisher’s stream, from the start')
  })

  it('keeps the conditions of each action', async () => {
    const { user, device, native } = await launch({ eligible: true })
    await chooseAction(user, row(first.title), 'Download')
    await act(async () => native.downloads.finish(first.title))
    await openActions(user, row(first.title))
    expect(groups()[0]).toEqual(['Play next', 'Add to queue'])
    await closeSheet(user)

    act(() => device.goOffline())
    await openActions(user, row(second.title))
    expect(groups(second.title)).toEqual([['Play next', 'Add to queue', 'Download'], ['Mark played']])
  })

  it.each([
    ['Play next', [first.title, third.title]],
    ['Add to queue', [third.title, first.title]],
  ])('%s queues the episode and closes the sheet', async (name, order) => {
    const { user } = await launch()
    await chooseAction(user, row(first.title), name)
    expect(findSheet()).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Queue' }))
    const queue = await screen.findByRole('list', { name: 'Queued episodes' })
    expect(within(queue).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(order)
  })

  it('Download starts the download and closes the sheet', async () => {
    const { user, native } = await launch()
    await chooseAction(user, row(first.title), 'Download')
    expect(findSheet()).toBeNull()
    expect(native.downloads.running()).toEqual([first.title])
  })

  it('marks the episode played and unplayed, closing each time', async () => {
    const { user, data, secondId } = await launch()
    await chooseAction(user, row(second.title), 'Mark played')
    expect(findSheet()).toBeNull()
    await waitFor(() => expect(data.savedState(secondId)).toMatchObject({ played: true }))

    await chooseAction(user, row(second.title), 'Mark unplayed')
    expect(findSheet()).toBeNull()
    await waitFor(() => expect(data.savedState(secondId)).toMatchObject({ played: false, positionSeconds: 0 }))
  })

  it('Play from here starts sequential playback and closes the sheet', async () => {
    const { user, native } = await launch()
    await chooseAction(user, row(second.title), 'Play from here')
    expect(findSheet()).toBeNull()
    await waitFor(() => expect(native.audio.loaded).toMatchObject({
      episode: { title: second.title }, position: 0, sequenceNext: third.title,
    }))
  })

  it('Remove ads asks for an ad-free copy and closes the sheet', async () => {
    const { user, requested, firstId } = await launch({ eligible: true })
    await openActions(user, row(first.title))
    await user.click(await within(sheet()).findByRole('button', { name: 'Remove ads' }))
    expect(findSheet()).toBeNull()
    expect(requested).toEqual([firstId])
    expect(await within(row(first.title)).findByText('Ad removal queued')).toBeInTheDocument()
  })

  it('offers Retry ad removal with the same explanation', async () => {
    const { user, requested, firstId } = await launch({ eligible: true, removal: 'unavailable' })
    await openActions(user, row(first.title))
    await user.click(await within(sheet()).findByRole('button', { name: 'Remove ads' }))
    await within(row(first.title)).findByText('Ad removal unavailable')

    await openActions(user, row(first.title))
    expect(action('Retry ad removal')).toHaveAccessibleDescription('Prepares an ad-free copy')
    await user.click(action('Retry ad removal'))
    expect(findSheet()).toBeNull()
    expect(requested).toEqual([firstId, firstId])
  })

  it('Play Original starts the publisher’s stream and closes the sheet', async () => {
    const { user, native } = await launch({ eligible: true })
    await openActions(user, row(second.title))
    await user.click(await within(sheet(second.title)).findByRole('button', { name: 'Play Original' }))
    expect(findSheet()).toBeNull()
    expect(native.audio.publisherOnly).toBe(true)
    expect(playback(native)).toMatchObject({ playing: true, position: 0 })
  })
})
