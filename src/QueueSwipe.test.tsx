import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { playback } from './test/nativePlayback'
import { owner, show } from './test/shows'
import { openActions, saveOn, setIphoneVisibility } from './test/ui'

// Swiping a queued episode left to uncover Remove, and tapping that.

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

const all = ['Alpha', 'Bravo', 'Charlie']

/** TinCan open at the queue, holding these episodes in this order. */
async function atQueue(titles = all) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const ids = data.ingest(podcastId, titles.map((title) => ({ title, publishedAt: '2026-01-01T00:00:00Z', durationSeconds: 600 })))
  ids.forEach((episodeId, i) => data.seedEpisodeState({ episodeId, podcastId, positionSeconds: 0, played: false, queueOrder: i + 1 }))
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Queue' }))
  await screen.findByRole('list', { name: 'Queued episodes' })
  const other = data.anotherDevice()
  return {
    data,
    native,
    device,
    user,
    writes: () => data.stateWrites().length,
    order: (title: string) => data.savedState(ids[titles.indexOf(title)])?.queueOrder ?? null,
    elsewhere: (title: string, queueOrder: number | null) => saveOn(other, ids[titles.indexOf(title)], podcastId, { queueOrder }),
  }
}

const queued = () =>
  within(screen.getByRole('list', { name: 'Queued episodes' })).getAllByRole('heading').map((heading) => heading.textContent)
const title = (name: string) => screen.getByRole('button', { name })
const row = (name: string) => title(name).closest('li')!
const handle = (name: string) => screen.getByRole('button', { name: `More actions for ${name}` })
/** The uncovered Remove of this episode, if the listener can reach it. */
const remove = (name: string) => screen.queryByRole('button', { name: `Remove ${name}` })
/** Every Remove uncovered. */
const uncovered = () => screen.queryAllByRole('button', { name: /^Remove / }).map((button) => button.getAttribute('aria-label'))

const START = { x: 250, y: 200 }
const point = (dx: number, dy: number) => ({ clientX: START.x + dx, clientY: START.y + dy })
const down = (on: Element) => fireEvent.touchStart(on, { touches: [point(0, 0)], changedTouches: [point(0, 0)] })
/** Gives whether the browser is left to scroll. */
const move = (on: Element, dx: number, dy = 0) => fireEvent.touchMove(on, { touches: [point(dx, dy)], changedTouches: [point(dx, dy)] })

/** Lifts the finger; the browser then clicks, if nothing stops it and the finger never went far. */
async function up(on: Element, dx = 0, dy = 0) {
  const clicks = fireEvent.touchEnd(on, { touches: [], changedTouches: [point(dx, dy)] })
  if (clicks && Math.hypot(dx, dy) <= 10) fireEvent.click(on)
  await act(async () => {})
  return clicks
}

async function tap(on: Element) {
  fireEvent.pointerDown(on)
  down(on)
  return up(on)
}

/** Swipes by this much, a step at a time, and lets go. */
async function swipe(on: Element, dx: number, dy = 0) {
  down(on)
  for (let step = 1; step <= 10; step++) move(on, (dx * step) / 10, (dy * step) / 10)
  await up(on, dx, dy)
}

describe('swiping a queued episode left', () => {
  it('uncovers Remove, and a tap on that takes the episode off the queue', async () => {
    const { user, order, writes } = await atQueue()
    const already = writes()

    await swipe(title('Bravo'), -90)
    expect(queued()).toEqual(all)
    expect(writes()).toBe(already)
    await user.click(remove('Bravo')!)

    expect(queued()).toEqual(['Alpha', 'Charlie'])
    expect(order('Bravo')).toBeNull()
    expect(writes()).toBe(already + 1)
    expect(uncovered()).toEqual([])
    expect(handle('Charlie')).toHaveFocus()
  })

  it.each([
    ['past half its width', -50, ['Remove Bravo']],
    ['short of half its width', -42, []],
    ['right', 90, []],
  ])('leaves Remove as it should when let go %s', async (_, dx, expected) => {
    await atQueue()
    await swipe(title('Bravo'), dx)
    expect(uncovered()).toEqual(expected)
  })

  it('closes when let go after coming most of the way back', async () => {
    await atQueue()
    const on = title('Bravo')
    down(on)
    move(on, -100)
    move(on, -20)
    await up(on, -20)
    expect(uncovered()).toEqual([])
  })

  it('removes nothing by itself, however long', async () => {
    const { writes } = await atQueue()
    const already = writes()
    await swipe(title('Bravo'), -240)
    expect(queued()).toEqual(all)
    expect(writes()).toBe(already)
    expect(uncovered()).toEqual(['Remove Bravo'])
  })

  it('opens again from open, and closes when swiped back right', async () => {
    await atQueue()
    await swipe(title('Bravo'), -90)
    await swipe(title('Bravo'), -30)
    expect(uncovered()).toEqual(['Remove Bravo'])
    // Even begun on Remove itself, which it doesn't press.
    const on = remove('Bravo')!
    await swipe(on, 60)
    expect(uncovered()).toEqual([])
    expect(queued()).toEqual(all)
  })

  it('does nothing on the handle', async () => {
    await atQueue()
    await swipe(handle('Bravo'), -90)
    expect(uncovered()).toEqual([])
    expect(queued()).toEqual(all)
  })

  it('keeps Remove out of reach until let go open', async () => {
    await atQueue()
    const buttons = () => within(row('Bravo')).getAllByRole('button').length
    expect(buttons()).toBe(3)
    const on = title('Bravo')
    down(on)
    move(on, -70)
    expect(uncovered()).toEqual([])
    expect(screen.getByText('Remove').closest('[inert]')).not.toBeNull()
    await up(on, -70)
    expect(remove('Bravo')).toBeInTheDocument()
    expect(buttons()).toBe(4)
  })

  it('moves the focus to the one before from the last, then to the heading', async () => {
    const { user } = await atQueue(['Alpha', 'Bravo'])
    await swipe(title('Bravo'), -90)
    await user.click(remove('Bravo')!)
    expect(handle('Alpha')).toHaveFocus()
    await swipe(title('Alpha'), -90)
    await user.click(remove('Alpha')!)
    expect(screen.getByRole('heading', { name: 'Queue' })).toHaveFocus()
  })

  it('saves a removal made offline once back online', async () => {
    const { data, device, user, order } = await atQueue()
    act(() => {
      device.goOffline()
      data.goOffline()
    })
    await swipe(title('Bravo'), -90)
    await user.click(remove('Bravo')!)
    expect(queued()).toEqual(['Alpha', 'Charlie'])
    expect(order('Bravo')).toBe(2)

    act(() => data.goOnline())
    await act(async () => device.goOnline())
    await waitFor(() => expect(order('Bravo')).toBeNull())
  })
})

describe('an uncovered Remove', () => {
  it('closes as another row is swiped, so that one is open at a time', async () => {
    await atQueue()
    await swipe(title('Bravo'), -90)
    await swipe(title('Charlie'), -90)
    expect(uncovered()).toEqual(['Remove Charlie'])
  })

  it.each([
    ['its own title', () => title('Bravo')],
    ['its own artwork', () => screen.getByRole('button', { name: 'Play Bravo' })],
    ['its own handle', () => handle('Bravo')],
    ['another title', () => title('Alpha')],
    ['another card', () => row('Alpha')],
    ['another artwork', () => screen.getByRole('button', { name: 'Play Alpha' })],
    ['another handle', () => handle('Alpha')],
    ['the gear', () => screen.getByRole('button', { name: 'Settings' })],
    ['a tab', () => screen.getByRole('button', { name: 'Latest' })],
    ['the heading', () => screen.getByRole('heading', { name: 'Queue' })],
  ])('closes on a tap on %s, which does nothing else', async (_, target) => {
    const { native, user } = await atQueue()
    for (const press of [tap, (on: Element) => user.click(on)]) {
      await swipe(title('Bravo'), -90)
      expect(uncovered()).toEqual(['Remove Bravo'])

      await press(target())

      expect(uncovered()).toEqual([])
      expect(screen.getByRole('heading', { name: 'Queue' })).toBeInTheDocument()
      expect(queued()).toEqual(all)
      expect(screen.queryByRole('group')).not.toBeInTheDocument()
      expect(playback(native).address).toBeNull()
    }
    // The next tap is an ordinary one.
    await tap(title('Alpha'))
    expect(await screen.findByRole('heading', { name: 'Alpha', level: 1 })).toBeInTheDocument()
  })

  it('closes as the page scrolls', async () => {
    await atQueue()
    await swipe(title('Bravo'), -90)
    expect(uncovered()).toEqual(['Remove Bravo'])
    fireEvent.scroll(window)
    expect(uncovered()).toEqual([])
  })

  it('closes on a mostly vertical movement on its row, even where nothing scrolls', async () => {
    await atQueue()
    await swipe(title('Bravo'), -90)
    await swipe(remove('Bravo')!, 0, -60)
    expect(uncovered()).toEqual([])
    expect(queued()).toEqual(all)
  })

  it.each(['Bravo', 'Charlie'])('closes as %s is dragged', async (dragged) => {
    await atQueue()
    await swipe(title('Bravo'), -90)
    expect(uncovered()).toEqual(['Remove Bravo'])
    const on = handle(dragged)
    down(on)
    move(on, 0, 30)
    expect(document.querySelector('.dragged-episode')).toBeInTheDocument()
    await up(on, 0, 30)
    expect(uncovered()).toEqual([])
  })

  it.each([
    ['another episode leaves the queue', 'Alpha', null],
    ['another episode moves', 'Alpha', 9],
    ['its own episode moves', 'Bravo', 9],
    ['its own episode leaves the queue', 'Bravo', null],
  ])('closes when %s', async (_, changed, to) => {
    const { elsewhere } = await atQueue()
    await swipe(title('Bravo'), -90)
    expect(uncovered()).toEqual(['Remove Bravo'])
    await elsewhere(changed, to)
    expect(uncovered()).toEqual([])
  })

  it('is closed on coming back to the screen', async () => {
    const { user } = await atQueue()
    await swipe(title('Bravo'), -90)
    // The first tap only closes it. Going by a click alone, as VoiceOver would, does the same.
    await user.click(screen.getByRole('button', { name: 'Latest' }))
    await user.click(screen.getByRole('button', { name: 'Latest' }))
    await user.click(screen.getByRole('button', { name: 'Queue' }))
    await screen.findByRole('list', { name: 'Queued episodes' })
    expect(uncovered()).toEqual([])
  })
})

describe('a swipe and the other gestures', () => {
  it.each([
    ['its title', () => title('Bravo')],
    ['its artwork', () => screen.getByRole('button', { name: 'Play Bravo' })],
  ])('neither opens nor plays the episode, begun on %s', async (_, target) => {
    const { native } = await atQueue()
    const on = target()
    down(on)
    move(on, -9)
    // Even this short, letting go would click if not stopped.
    expect(await up(on, -9)).toBe(false)
    await swipe(on, -90)

    expect(screen.getByRole('heading', { name: 'Queue' })).toBeInTheDocument()
    expect(playback(native).address).toBeNull()
  })

  it('keeps the page from scrolling and refreshing, wherever the finger then goes', async () => {
    await atQueue()
    const on = title('Bravo')
    down(on)
    expect(move(on, -14, 12)).toBe(false)
    expect(move(on, -60, 200)).toBe(false)
    expect(document.querySelector('.pull-refresh')).not.toHaveClass('following')
    await up(on, -60, 200)
    expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument()
    expect(uncovered()).toEqual(['Remove Bravo'])
  })

  it('leaves a mostly vertical movement to scroll, and to pull to refresh, wherever it then goes', async () => {
    await atQueue()
    const on = title('Bravo')
    down(on)
    expect(move(on, -5, -9)).toBe(true)
    expect(move(on, -90, -12)).toBe(true)
    await up(on, -90, -12)
    expect(uncovered()).toEqual([])

    down(on)
    move(on, -5, 12)
    expect(document.querySelector('.pull-refresh')).toHaveClass('following')
    await up(on, -5, 12)
  })

  it('leaves pulling to refresh working after one', async () => {
    await atQueue()
    await swipe(title('Bravo'), -90)
    const on = title('Alpha')
    down(on)
    move(on, 0, 30)
    expect(document.querySelector('.pull-refresh')).toHaveClass('following')
    await up(on, 0, 30)
  })

  it('still swipes a row whose menu, or another’s, is open', async () => {
    const { user } = await atQueue()
    await openActions(user, row('Bravo'))
    fireEvent.pointerDown(title('Bravo'))
    await swipe(title('Bravo'), -90)
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(uncovered()).toEqual(['Remove Bravo'])
  })
})

describe('a swipe that is interrupted', () => {
  it.each([
    ['the system takes the touch away', async (on: Element) => void fireEvent.touchCancel(on, { touches: [] })],
    ['the app is hidden', async (_: Element, native: FakeNativeBridge) => setIphoneVisibility({ native }, 'hidden')],
    ['a second finger comes down', async (on: Element) => void fireEvent.touchStart(on, { touches: [point(0, 0), point(9, 9)] })],
  ])('closes the row when %s', async (_, interrupt) => {
    const { native } = await atQueue()
    for (const open of [false, true]) {
      if (open) await swipe(title('Bravo'), -90)
      const on = title('Bravo')
      down(on)
      move(on, open ? -20 : -90)
      await interrupt(on, native)
      expect(screen.queryByText('Remove')).not.toBeInTheDocument()
      await up(on, -90)
      expect(uncovered()).toEqual([])
    }
    await swipe(title('Bravo'), -90)
    expect(uncovered()).toEqual(['Remove Bravo'])
  })

  it.each([
    ['another episode', 'Alpha'],
    ['the episode itself', 'Bravo'],
  ])('closes the row when %s leaves the queue meanwhile', async (_, gone) => {
    const { elsewhere } = await atQueue()
    const on = title('Bravo')
    down(on)
    move(on, -90)
    expect(screen.getByText('Remove')).toBeInTheDocument()
    await elsewhere(gone, null)
    expect(screen.queryByText('Remove')).not.toBeInTheDocument()
    // Out of the page, its touch isn't heard any more.
    if (on.isConnected) {
      expect(move(on, -90, 50)).toBe(false)
      await up(on, -90, 50)
    }
    expect(uncovered()).toEqual([])

    const next = title('Charlie')
    down(next)
    move(next, 0, 30)
    expect(document.querySelector('.pull-refresh')).toHaveClass('following')
    await up(next, 0, 30)
  })
})

describe('sliding', () => {
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'animate')
    vi.unstubAllGlobals()
  })

  it.each([
    ['slides shut', false],
    ['shuts at once, with less motion asked for', true],
  ])('%s', async (_, reduced) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reduced && query.includes('reduced-motion'),
      addEventListener() {},
      removeEventListener() {},
    }))
    Element.prototype.animate = () => ({ cancel() {} }) as unknown as Animation
    await atQueue()
    await swipe(title('Bravo'), -90)

    await tap(title('Alpha'))

    // Out of reach at once either way, though it may still show as the row slides over it.
    expect(uncovered()).toEqual([])
    expect(screen.queryAllByText('Remove')).toHaveLength(reduced ? 0 : 1)
    await waitFor(() => expect(screen.queryByText('Remove')).not.toBeInTheDocument())
  })
})
