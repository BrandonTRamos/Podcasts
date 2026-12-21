import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { playback } from './test/nativePlayback'
import { owner, show } from './test/shows'
import { finger, lifted, openActions, saveOn, setIphoneVisibility } from './test/ui'

// Dragging a queued episode by its handle to another place in the queue.

/** Where the queue starts on the screen, and how tall a row is: jsdom has no layout, so this stands in for one. */
const TOP = 100
const ROW = 60

/** The rows of the queue the listener sees, with the gap a dragged one leaves among them. */
const visibleRows = () => Array.from(document.querySelectorAll<HTMLElement>('main ol[aria-label="Queued episodes"] > li:not([hidden])'))

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const at = visibleRows().indexOf(this.closest('li')!)
    return at === -1 ? new DOMRect() : new DOMRect(0, TOP + at * ROW, 300, ROW)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

const all = ['Alpha', 'Bravo', 'Charlie', 'Delta']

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
    /** Another device puts the episode at this place in the order, or takes it off the queue. */
    elsewhere: (title: string, queueOrder: number | null) => saveOn(other, ids[titles.indexOf(title)], podcastId, { queueOrder }),
    /** The order the backend has, as another device would show it. */
    saved: () =>
      titles
        .map((title, i) => ({ title, order: data.savedState(ids[i])?.queueOrder ?? null }))
        .filter(({ order }) => order !== null)
        .sort((a, b) => a.order! - b.order!)
        .map(({ title }) => title),
  }
}

/** The queue from the top, as shown: titles, and "gap" where the dragged episode would land. */
const shown = () => visibleRows().map((row) => within(row).queryByRole('heading')?.textContent ?? 'gap')
const handle = (title: string) => screen.getByRole('button', { name: `More actions for ${title}` })
/** The title on the lifted card under the finger, if one shows. */
const card = () => document.querySelector('.dragged-episode:not([hidden]) h2')?.textContent ?? null
/** The middle of the place at this index, a little into its top or bottom half. */
const over = (index: number, half: 'top' | 'bottom') => TOP + index * ROW + (half === 'top' ? 10 : 50)

/** Presses the handle and drags by it to `y`, without letting go. Gives what the touch began on. */
function dragTo(title: string, y: number) {
  const held = handle(title)
  const from = held.getBoundingClientRect().top + ROW / 2
  fireEvent.touchStart(held, finger(from))
  fireEvent.touchMove(held, finger(from + (y > from ? 9 : -9)))
  fireEvent.touchMove(held, finger(y))
  return held
}

async function letGo(held: HTMLElement, y: number) {
  fireEvent.touchEnd(held, lifted(y))
  await act(async () => {})
}

describe('dragging a queued episode by its handle', () => {
  it.each([
    ['down a place', 'Bravo', over(2, 'bottom'), ['Alpha', 'Charlie', 'Bravo', 'Delta']],
    ['up a place', 'Charlie', over(1, 'top'), ['Alpha', 'Charlie', 'Bravo', 'Delta']],
    ['to the top', 'Delta', over(0, 'top'), ['Delta', 'Alpha', 'Bravo', 'Charlie']],
    ['to the end', 'Alpha', over(3, 'bottom'), ['Bravo', 'Charlie', 'Delta', 'Alpha']],
    ['above the top', 'Charlie', 20, ['Charlie', 'Alpha', 'Bravo', 'Delta']],
    ['past the end', 'Bravo', 600, ['Alpha', 'Charlie', 'Delta', 'Bravo']],
  ])('moves it %s, in one change', async (_, title, y, order) => {
    const { saved, writes } = await atQueue()
    const already = writes()

    await letGo(dragTo(title, y), y)

    expect(shown()).toEqual(order)
    expect(saved()).toEqual(order)
    expect(writes()).toBe(already + 1)
    expect(card()).toBeNull()
  })

  it('leaves room where it would land as it goes, with its card under the finger', async () => {
    await atQueue()

    const held = dragTo('Bravo', over(1, 'top'))
    expect(card()).toBe('Bravo')
    expect(shown()).toEqual(['Alpha', 'gap', 'Charlie', 'Delta'])
    fireEvent.touchMove(held, finger(over(3, 'bottom')))
    expect(shown()).toEqual(['Alpha', 'Charlie', 'Delta', 'gap'])
    fireEvent.touchMove(held, finger(over(0, 'top')))
    expect(shown()).toEqual(['gap', 'Alpha', 'Charlie', 'Delta'])
  })

  it('changes nothing when dropped where it started', async () => {
    const { saved, writes } = await atQueue()
    const already = writes()

    const held = dragTo('Bravo', over(3, 'bottom'))
    fireEvent.touchMove(held, finger(over(1, 'top')))
    expect(shown()).toEqual(['Alpha', 'gap', 'Charlie', 'Delta'])
    await letGo(held, over(1, 'top'))

    expect(shown()).toEqual(all)
    expect(saved()).toEqual(all)
    expect(writes()).toBe(already)
  })

  it('drags nothing until the finger has moved, however long it is held, and then opens the menu', async () => {
    const { user, writes } = await atQueue()
    const already = writes()
    const held = handle('Bravo')

    fireEvent.touchStart(held, finger(200))
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)))
    fireEvent.touchMove(held, finger(208))
    expect(card()).toBeNull()
    expect(fireEvent.touchEnd(held, lifted(208))).toBe(true)
    await user.click(held)

    expect(screen.getByRole('group', { name: 'More actions for Bravo' })).toBeInTheDocument()
    expect(writes()).toBe(already)
  })

  it('never opens, plays or shows the menu of what it drags', async () => {
    const { native } = await atQueue()

    const held = dragTo('Bravo', over(3, 'bottom'))
    // Not cancelled, letting go would click.
    expect(fireEvent.touchEnd(held, lifted(over(3, 'bottom')))).toBe(false)
    fireEvent.click(held)
    await act(async () => {})

    expect(screen.getByRole('heading', { name: 'Queue' })).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(playback(native).address).toBeNull()
  })

  it.each(['Bravo', 'Delta'])('closes the open menu of %s as Bravo is dragged', async (title) => {
    const { user } = await atQueue()
    await openActions(user, handle(title).closest('li')!)

    const y = over(2, 'bottom')
    await letGo(dragTo('Bravo', y), y)

    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(handle(title)).toHaveAttribute('aria-expanded', 'false')
  })

  it('never pulls to refresh', async () => {
    await atQueue()
    const held = handle('Alpha')

    fireEvent.touchStart(held, finger(130))
    fireEvent.touchMove(held, finger(330))
    expect(document.querySelector('.pull-refresh')).not.toHaveClass('following')
    fireEvent.touchMove(held, finger(400))
    await letGo(held, 400)

    expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument()
  })

  it('scrolls the page near its top and foot, clear of the bars', async () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    await atQueue()
    // The room each row's style keeps for the bars, which jsdom doesn't work out.
    for (const row of visibleRows()) Object.assign(row.style, { scrollMarginTop: '100px', scrollMarginBottom: '160px' })
    const frames = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)))
    const scrolled = () => scrollBy.mock.calls.map(([, by]) => Math.sign(by as unknown as number))

    const held = dragTo('Bravo', 300)
    await frames()
    expect(scrolled()).toEqual([])
    fireEvent.touchMove(held, finger(window.innerHeight - 170))
    await frames()
    expect(new Set(scrolled())).toEqual(new Set([1]))
    scrollBy.mockClear()
    fireEvent.touchMove(held, finger(110))
    await frames()
    expect(new Set(scrolled())).toEqual(new Set([-1]))
    await letGo(held, 110)
    scrollBy.mockClear()
    await frames()
    expect(scrolled()).toEqual([])
  })
})

describe('a drag that is interrupted', () => {
  it.each([
    ['the system takes the touch away', async (held: HTMLElement) => void fireEvent.touchCancel(held, { touches: [] })],
    ['the app is hidden', async (_: HTMLElement, native: FakeNativeBridge) => setIphoneVisibility({ native }, 'hidden')],
  ])('puts the row back and saves nothing when %s', async (_, interrupt) => {
    const { native, saved, writes, user } = await atQueue()
    const already = writes()
    const held = dragTo('Bravo', over(3, 'bottom'))

    await interrupt(held, native)

    expect(card()).toBeNull()
    expect(shown()).toEqual(all)
    fireEvent.touchMove(held, finger(over(0, 'top')))
    await letGo(held, over(0, 'top'))
    expect(shown()).toEqual(all)
    expect(saved()).toEqual(all)
    expect(writes()).toBe(already)
    // Its handle works as before.
    await user.click(handle('Bravo'))
    expect(screen.getByRole('group', { name: 'More actions for Bravo' })).toBeInTheDocument()
  })
})

describe('the queue changing during a drag', () => {
  it('shows the change at once, and drops below the neighbor above', async () => {
    const queue = await atQueue()
    const held = dragTo('Delta', over(1, 'top'))
    expect(shown()).toEqual(['Alpha', 'gap', 'Bravo', 'Charlie'])

    await queue.elsewhere('Alpha', 2.5)
    expect(shown()).toEqual(['Bravo', 'Alpha', 'gap', 'Charlie'])
    const already = queue.writes()
    await letGo(held, over(1, 'top'))

    expect(shown()).toEqual(['Bravo', 'Alpha', 'Delta', 'Charlie'])
    expect(queue.saved()).toEqual(['Bravo', 'Alpha', 'Delta', 'Charlie'])
    expect(queue.writes()).toBe(already + 1)
  })

  it('drops above the neighbor below when the one above has gone', async () => {
    const queue = await atQueue()
    const held = dragTo('Alpha', over(2, 'bottom'))

    await queue.elsewhere('Charlie', null)
    expect(shown()).toEqual(['Bravo', 'gap', 'Delta'])
    await letGo(held, over(2, 'bottom'))

    expect(queue.saved()).toEqual(['Bravo', 'Alpha', 'Delta'])
  })

  it('moves nothing when neither neighbor is still queued', async () => {
    const queue = await atQueue()
    const held = dragTo('Alpha', over(2, 'bottom'))

    await queue.elsewhere('Charlie', null)
    await queue.elsewhere('Delta', null)
    expect(shown()).toEqual(['gap', 'Bravo'])
    const already = queue.writes()
    await letGo(held, over(2, 'bottom'))

    expect(shown()).toEqual(['Alpha', 'Bravo'])
    expect(queue.writes()).toBe(already)
  })

  it('leaves the episode where another device put it when dropped without going anywhere', async () => {
    const queue = await atQueue()
    const held = dragTo('Bravo', over(1, 'top'))

    await queue.elsewhere('Bravo', 9)
    const already = queue.writes()
    await letGo(held, over(1, 'top'))

    expect(shown()).toEqual(['Alpha', 'Charlie', 'Delta', 'Bravo'])
    expect(queue.writes()).toBe(already)
  })

  it.each([
    ['others are', all],
    ['nothing is', ['Alpha']],
  ])('moves nothing when the dragged episode has left the queue and %s left in it', async (_, titles) => {
    const queue = await atQueue(titles)
    const held = dragTo('Alpha', 250)

    await queue.elsewhere('Alpha', null)
    expect(card()).toBeNull()
    expect(shown()).toEqual(titles.slice(1))
    // The touch is heard only while what it began on is in the page.
    expect(held).toBeInTheDocument()
    fireEvent.touchMove(held, finger(over(0, 'top')))
    const already = queue.writes()
    await letGo(held, over(0, 'top'))

    expect(shown()).toEqual(titles.slice(1))
    expect(queue.saved()).toEqual(titles.slice(1))
    expect(queue.writes()).toBe(already)
    expect(held).not.toBeInTheDocument()
  })
})

it('saves a drop made offline once back online', async () => {
  const { data, device, saved } = await atQueue()
  act(() => {
    device.goOffline()
    data.goOffline()
  })

  await letGo(dragTo('Delta', over(0, 'top')), over(0, 'top'))
  expect(shown()).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie'])
  expect(saved()).toEqual(all)

  act(() => data.goOnline())
  await act(async () => device.goOnline())
  await waitFor(() => expect(saved()).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie']))
})

describe('sliding', () => {
  /** What slid, by the title of its row. The browser is given animations that end at once, which jsdom has none of. */
  function watchSlides() {
    const slid: string[] = []
    Element.prototype.animate = function (this: Element) {
      slid.push(this.querySelector('h2')?.textContent ?? 'gap')
      const animation = { cancel() {}, onfinish: null as (() => void) | null }
      queueMicrotask(() => animation.onfinish?.())
      return animation as unknown as Animation
    }
    return slid
  }
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'animate')
    vi.unstubAllGlobals()
  })

  it.each([
    ['slides', false, ['Charlie', 'gap']],
    ['only jumps, with less motion asked for,', true, []],
  ])('the row passed %s out of the way', async (_, reduced, expected) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reduced && query.includes('reduced-motion'),
      addEventListener() {},
      removeEventListener() {},
    }))
    const slid = watchSlides()
    await atQueue()
    const held = dragTo('Bravo', over(1, 'top'))
    slid.length = 0

    fireEvent.touchMove(held, finger(over(2, 'bottom')))

    expect(shown()).toEqual(['Alpha', 'Charlie', 'gap', 'Delta'])
    expect(slid.sort()).toEqual(expected)
    await letGo(held, over(2, 'bottom'))
    expect(shown()).toEqual(['Alpha', 'Charlie', 'Bravo', 'Delta'])
  })
})
