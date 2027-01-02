import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LONG_PRESS_MS } from './longPress'
import { HOLD_MS, usePressToDrag } from './pressToDrag'
import { useSwipeRow } from './swipeRow'
import { launch } from './test/books'
import { fakeDataApi } from './test/fakes'
import { playback } from './test/nativePlayback'
import { first, rome, second, show } from './test/shows'
import { fingerAt } from './test/swipe'
import { miniPlayer, openActions, openPreview, openSettings, openShowNotes, plays, setIphoneVisibility, stubReducedMotion } from './test/ui'

// Swiping right from the left edge to go back.

const pilot = { title: 'Rome 1', publishedAt: null, durationSeconds: 600, enclosureUrl: 'https://media.example.com/rome/1.mp3' }

async function open() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  data.ingest(podcastId, [{ ...first, id: 'first' }, { ...second, id: 'second' }])
  data.seedEpisodeState({ episodeId: 'second', podcastId, positionSeconds: 0, played: false, queueOrder: 1 })
  data.listInDirectory(rome)
  data.publishPreview(rome.feedUrl, { ...rome, episodes: [pilot] })
  const app = await launch(data)
  await screen.findByRole('list', { name: 'Latest episodes' })
  return { ...app, podcastId }
}

type User = Awaited<ReturnType<typeof open>>['user']

const edge = fingerAt()
const page = () => screen.getByRole('main')
const expectScreen = async (title: string) => expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
const back = () => screen.getByRole('button', { name: /^Back to/ })
/** An episode's open menu, beside its row or in a sheet. */
const menu = () => screen.queryByRole('group', { name: /^More actions/ }) ?? screen.queryByRole('dialog')
const swipeBack = (on: Element = page()) => edge.swipe(on, 150)

async function rowIn(list: string, title: string) {
  return within(await screen.findByRole('list', { name: list })).getByRole('heading', { name: title }).closest('li')!
}
const openCover = async (user: User) => user.click((await within(page()).findAllByRole('button', { name: `Open podcast ${show.title}` }))[0])
const openEpisode = async (user: User, list: string, title: string) => openShowNotes(user, await rowIn(list, title))

async function play(user: User, title: string) {
  await user.click(within(await rowIn('Latest episodes', title)).getByRole('button', { name: plays(title) }))
}
async function openNowPlaying(user: User, title: string) {
  await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(title) }))
  await screen.findByRole('button', { name: 'Close now playing' })
}

describe('swiping right from the left edge', () => {
  it('goes back one screen at a time', async () => {
    const { user } = await open()
    await openCover(user)
    await openEpisode(user, 'Episodes', first.title)
    await expectScreen(first.title)

    await swipeBack()
    await expectScreen(show.title)
    await swipeBack()
    await expectScreen('Latest')
  })

  it.each<[string, (user: User) => Promise<void>, string]>([
    ['Settings', openSettings, 'Latest'],
    ['a podcast preview', (user) => openPreview(user, rome.title), 'Search'],
    ['a preview episode', async (user) => {
      await openPreview(user, rome.title)
      await openEpisode(user, 'Episodes', pilot.title)
    }, rome.title],
  ])('goes back from %s', async (_, reach, to) => {
    const { user } = await open()
    await reach(user)
    expect(back()).toBeInTheDocument()
    await swipeBack()
    await expectScreen(to)
  })

  it('reopens Now Playing, as Back does', async () => {
    const { user } = await open()
    await play(user, first.title)
    await openNowPlaying(user, first.title)
    await openCover(user)
    await expectScreen(show.title)
    await swipeBack()
    expect(await screen.findByRole('button', { name: 'Close now playing' })).toBeInTheDocument()
  })

  it('works from the empty page below a short screen', async () => {
    const { user } = await open()
    await openCover(user)
    await swipeBack(document.body)
    await expectScreen('Latest')
  })

  it('stays when let go early, or after coming most of the way back', async () => {
    const { user } = await open()
    await openCover(user)
    await edge.swipe(page(), 50)
    await expectScreen(show.title)

    edge.down(page())
    edge.move(page(), 200)
    edge.move(page(), 30)
    await edge.up(page(), 30)
    await expectScreen(show.title)
  })

  it('needs a finger that starts at the edge and goes right', async () => {
    const { user } = await open()
    await openCover(user)
    await fingerAt(40).swipe(page(), 150)
    await edge.swipe(page(), -10)
    await edge.swipe(page(), 60, -150)
    await expectScreen(show.title)
    await fingerAt(18).swipe(page(), 150)
    await expectScreen('Latest')
  })

  it('neither opens nor plays what it began on', async () => {
    const { user, native } = await open()
    await openCover(user)
    const title = within(await rowIn('Episodes', first.title)).getByRole('button', { name: first.title })
    edge.down(title)
    edge.move(title, 9)
    // Even this short, letting go would click if not stopped.
    expect(await edge.up(title, 9)).toBe(false)
    await expectScreen(show.title)
    expect(playback(native).address).toBeNull()
  })

  it('leaves a tap at the edge to work', async () => {
    const { user } = await open()
    await openCover(user)
    const title = within(await rowIn('Episodes', first.title)).getByRole('button', { name: first.title })
    edge.down(title)
    await edge.up(title)
    await expectScreen(first.title)
  })
})

describe('where swiping from the left edge is off', () => {
  const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name })
  /** The finger is left to the browser, and nothing is done. */
  async function expectIgnored(on: Element = page()) {
    edge.down(on)
    expect(edge.move(on, 150)).toBe(true)
    await edge.up(on, 150)
  }
  const stillOnShow = () => expect(screen.getByRole('heading', { level: 1, name: show.title, hidden: true })).toBeInTheDocument()

  it('is off on each tab’s own screen', async () => {
    const { user } = await open()
    for (const name of ['Latest', 'Library', 'Queue', 'Downloads', 'Search']) {
      await user.click(tab(name))
      await expectIgnored()
      expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { current: 'page' })).toHaveAccessibleName(name)
    }
  })

  it('leaves a row on a tab’s own screen its swipe', async () => {
    const { user } = await open()
    await user.click(tab('Queue'))
    const row = await rowIn('Queued episodes', second.title)
    await fingerAt(200).swipe(row, -90)
    expect(screen.getByRole('button', { name: `Remove ${second.title}` })).toBeInTheDocument()
    await edge.swipe(row, 90)
    expect(screen.queryByRole('button', { name: `Remove ${second.title}` })).not.toBeInTheDocument()
    await expectScreen('Queue')
  })

  it('is off in Now Playing, over a screen with a way back', async () => {
    const { user } = await open()
    await play(user, first.title)
    await openCover(user)
    await openNowPlaying(user, first.title)
    await expectIgnored()
    await user.click(screen.getByRole('button', { name: 'Close now playing' }))
    await expectScreen(show.title)
  })

  it('is off on the bars at the foot', async () => {
    const { user } = await open()
    await openCover(user)
    await expectIgnored(tab('Library'))
    await expectScreen(show.title)
  })

  it('is off while a menu is open, though the touch may close it', async () => {
    const { user } = await open()
    await openCover(user)
    await openActions(user, await rowIn('Episodes', first.title))
    expect(menu()).toBeInTheDocument()
    await swipeBack()
    stillOnShow()

    if (menu()) await user.keyboard('{Escape}')
    expect(menu()).not.toBeInTheDocument()
    await swipeBack()
    await expectScreen('Latest')
  })

  it.each<[string, (user: User) => Promise<HTMLElement>]>([
    ['a sheet', async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Show details' }))
      return screen.getByRole('dialog', { name: 'Show details' })
    }],
    ['a dialog', async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Show details' }))
      await user.selectOptions(screen.getByLabelText('Category'), 'New category…')
      return screen.getByRole('dialog', { name: 'New category' })
    }],
    ['a confirmation', async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Show details' }))
      await user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
      return screen.getByRole('alertdialog')
    }],
  ])('is off while %s is open', async (_, reach) => {
    const { user } = await open()
    await openCover(user)
    const overlay = await reach(user)
    await expectIgnored(overlay)
    await expectIgnored(page())
    stillOnShow()
  })

  it('works again once the sheet is closed', async () => {
    const { user } = await open()
    await openCover(user)
    await user.click(await screen.findByRole('button', { name: 'Show details' }))
    await user.click(screen.getByRole('button', { name: 'Close show details' }))
    await swipeBack()
    await expectScreen('Latest')
  })

  it.each<[string, Record<string, string>]>([
    ['marked modal', { 'aria-modal': 'true' }],
    ['a dialog', { role: 'dialog' }],
    ['an alert dialog', { role: 'alertdialog' }],
    ['a menu', { role: 'menu' }],
  ])('is off for any overlay that is %s, until it closes', async (_, attributes) => {
    const { user } = await open()
    await openCover(user)
    const overlay = document.body.appendChild(document.createElement('div'))
    for (const [name, value] of Object.entries(attributes)) overlay.setAttribute(name, value)
    try {
      await expectIgnored()
      stillOnShow()
      // On its way out it no longer counts.
      overlay.setAttribute('inert', '')
      await swipeBack()
      await expectScreen('Latest')
    } finally {
      overlay.remove()
    }
  })

  it('goes nowhere if something opens over the screen meanwhile', async () => {
    const { user } = await open()
    await openCover(user)
    const details = await screen.findByRole('button', { name: 'Show details' })
    edge.down(page())
    edge.move(page(), 150)
    fireEvent.click(details)
    await edge.up(page(), 150)
    stillOnShow()
  })
})

describe('swiping from the left edge and the other gestures', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
  const stopClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

  async function atShow() {
    const app = await open()
    await openCover(app.user)
    const row = await rowIn('Episodes', first.title)
    return { ...app, row }
  }

  it('never pulls to refresh, wherever the finger then goes', async () => {
    const { data } = await atShow()
    edge.down(page())
    expect(edge.move(page(), 10, 9)).toBe(false)
    edge.move(page(), 10, 400)
    await edge.up(page(), 10, 400)
    expect(data.refreshRequests()).toEqual([])
    await expectScreen(show.title)
  })

  it('leaves a pull down from the edge to refresh, wherever the finger then goes', async () => {
    const { data, podcastId } = await atShow()
    edge.down(page())
    edge.move(page(), 5, 12)
    edge.move(page(), 200, 400)
    await edge.up(page(), 200, 400)
    expect(data.refreshRequests()).toEqual([podcastId])
    await expectScreen(show.title)
  })

  it('opens no menu, however long the finger stays down', async () => {
    const { row } = await atShow()
    stopClock()
    edge.down(row)
    edge.move(row, 150)
    wait(LONG_PRESS_MS)
    fireEvent.contextMenu(row, edge.at(150))
    expect(menu()).not.toBeInTheDocument()
    vi.useRealTimers()
    await edge.up(row, 150)
    await expectScreen('Latest')
  })

  it('leaves the finger to a hold that opened a menu first', async () => {
    const { row } = await atShow()
    stopClock()
    edge.down(row)
    wait(LONG_PRESS_MS)
    expect(menu()).toBeInTheDocument()
    vi.useRealTimers()
    edge.move(row, 150)
    await edge.up(row, 150)
    expect(menu()).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: show.title, hidden: true })).toBeInTheDocument()
  })

  // No screen with a way back has rows to swipe or drag yet, so these put the app's own gestures on one.
  function Guest({ hold }: { hold: boolean }) {
    const list = useRef<HTMLUListElement>(null)
    const { swiped } = useSwipeRow(list, 100, 'guest')
    const [dragged, setDragged] = useState(false)
    const bind = usePressToDrag({ start: () => setDragged(true), move() {}, end: () => setDragged(false) }, { hold })
    return (
      <ul ref={list}>
        <li data-swipe="one">Swipe me{swiped && <span>{swiped.phase === 'open' ? 'Row open' : 'Row moving'}</span>}</li>
        <li {...bind('two')}>Drag me{dragged && <span>Dragging</span>}</li>
      </ul>
    )
  }
  async function withGuest(hold = true) {
    await atShow()
    render(<Guest hold={hold} />, { container: page().appendChild(document.createElement('div')) })
    return { row: screen.getByText('Swipe me'), item: screen.getByText('Drag me') }
  }
  const rowState = () => screen.queryByText(/^Row (open|moving)$/)?.textContent ?? null
  const dragging = () => screen.queryByText('Dragging') !== null

  it('never also swipes the row it began on', async () => {
    const { row } = await withGuest()
    edge.down(row)
    edge.move(row, 30)
    edge.move(row, -10)
    expect(rowState()).toBeNull()
    await edge.up(row, -10)
    await expectScreen(show.title)
  })

  it.each([false, true])('closes an open row and goes back, without swiping the row (row listening first: %s)', async (earlier) => {
    let row: HTMLElement
    if (earlier) {
      const { user } = await open()
      const host = document.body.appendChild(document.createElement('div'))
      render(<Guest hold />, { container: host })
      await openCover(user)
      page().appendChild(host)
      row = screen.getByText('Swipe me')
    } else ({ row } = await withGuest())
    await fingerAt(200).swipe(row, -90)
    expect(rowState()).toBe('Row open')
    edge.down(row)
    edge.move(row, 40)
    expect(rowState()).toBeNull()
    edge.move(row, 150)
    await edge.up(row, 150)
    await expectScreen('Latest')
  })

  it('leaves a leftward swipe from the edge to the row', async () => {
    const { row } = await withGuest()
    await fingerAt(20).swipe(row, -90)
    expect(rowState()).toBe('Row open')
    await expectScreen(show.title)
  })

  it('picks nothing up to drag', async () => {
    const { item } = await withGuest()
    stopClock()
    edge.down(item)
    edge.move(item, 150)
    wait(HOLD_MS)
    expect(dragging()).toBe(false)
    vi.useRealTimers()
    await edge.up(item, 150)
    await expectScreen('Latest')
  })

  it('leaves the finger to a drag picked up first', async () => {
    const { item } = await withGuest()
    stopClock()
    edge.down(item)
    wait(HOLD_MS)
    vi.useRealTimers()
    edge.move(item, 150)
    expect(dragging()).toBe(true)
    await edge.up(item, 150)
    await expectScreen(show.title)
  })

  it('leaves the finger to a handle that drags at once', async () => {
    const { item } = await withGuest(false)
    edge.down(item)
    edge.move(item, 150)
    expect(dragging()).toBe(true)
    await edge.up(item, 150)
    await expectScreen(show.title)
  })
})

describe('the screen under the finger', () => {
  beforeEach(() => {
    Element.prototype.animate = () => ({ cancel() {} }) as unknown as Animation
    stubReducedMotion(false)
  })
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'animate')
    Reflect.deleteProperty(document, 'visibilityState')
    vi.unstubAllGlobals()
  })

  /** How far right the screen is drawn from its place. */
  function shift() {
    let total = 0
    for (let at: HTMLElement | null = page(); at; at = at.parentElement) {
      const moved = /translate(?:3d|X)?\((-?[\d.]+)px/.exec(at.style.transform)
      if (moved) total += Number(moved[1])
    }
    return total
  }
  const settled = () => waitFor(() => {
    for (let at: HTMLElement | null = page(); at; at = at.parentElement) expect(at.style.transform).toBe('')
  })

  async function atShow() {
    const app = await open()
    await openCover(app.user)
    await expectScreen(show.title)
    return app
  }

  it('follows the finger and settles back when let go early', async () => {
    await atShow()
    edge.down(page())
    expect(edge.move(page(), 20)).toBe(false)
    const partway = shift()
    expect(partway).toBeGreaterThan(0)
    edge.move(page(), 50)
    expect(shift()).toBeGreaterThan(partway)
    await edge.up(page(), 50)
    await settled()
    await expectScreen(show.title)
  })

  it('leaves the screen it goes back to in its place', async () => {
    await atShow()
    await swipeBack()
    await expectScreen('Latest')
    expect(shift()).toBe(0)
  })

  it.each<[string, (app: Awaited<ReturnType<typeof open>>) => unknown]>([
    ['the system takes the touch away', () => fireEvent.touchCancel(page(), { touches: [] })],
    ['the app is hidden', (app) => setIphoneVisibility(app, 'hidden')],
    ['the page loses the focus', () => fireEvent.blur(window)],
    ['a second finger comes down', () => fireEvent.touchStart(page(), { touches: [edge.at(150), edge.at(200, 50)] })],
  ])('settles back, going nowhere, when %s', async (_, interrupt) => {
    const app = await atShow()
    edge.down(page())
    edge.move(page(), 150)
    expect(shift()).toBeGreaterThan(0)
    await interrupt(app)
    await settled()
    await edge.up(page(), 150)
    await expectScreen(show.title)

    await setIphoneVisibility(app, 'visible')
    await swipeBack()
    await expectScreen('Latest')
  })

  it('settles back when what the finger was on leaves the page', async () => {
    await atShow()
    const on = page().appendChild(document.createElement('span'))
    edge.down(on)
    edge.move(on, 150)
    on.remove()
    fireEvent.touchCancel(on, { touches: [] })
    await settled()
    await expectScreen(show.title)
  })

  it('stays still with less motion asked for, and still goes back', async () => {
    stubReducedMotion(true)
    const { user } = await atShow()
    await openEpisode(user, 'Episodes', first.title)
    edge.down(page())
    edge.move(page(), 150)
    expect(shift()).toBe(0)
    await edge.up(page(), 150)
    await expectScreen(show.title)
    await user.click(back())
    await expectScreen('Latest')
  })
})
