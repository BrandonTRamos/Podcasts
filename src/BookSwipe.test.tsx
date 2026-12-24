import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Book, BookDownload } from './books'
import { book, bookRow, button, connectShelf, launch } from './test/books'
import { fakeDataApi } from './test/fakes'
import { download } from './test/nativePlayback'
import { first, show } from './test/shows'
import { down, move, swipe, tap, up } from './test/swipe'
import { episodeRow, openExampleShow, openLibrary, setIphoneVisibility, stubReducedMotion } from './test/ui'

// How a book's download is going, in its row, and what a swipe left uncovers to do about it.

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Element.prototype, 'animate')
  Reflect.deleteProperty(document, 'visibilityState')
})

type App = Awaited<ReturnType<typeof launch>>
type Copy = Omit<BookDownload, 'book'>
/** A copy of a book in some state, matching the catalog unless said. */
const copy = (state: object) => ({ current: true, ...state }) as Copy

const leeward = { ...book, id: 'two', title: 'Leeward' }
const downloading = copy({ status: 'downloading', bytes: 430_000, total: 1_000_000 })
const stored = copy({ status: 'downloaded', bytes: 1_000_000 })
const changed = copy({ status: 'downloaded', bytes: 1_000_000, current: false })

const report = (app: App, state: Copy, of: Book = book) =>
  act(async () => app.native.books.report({ ...state, book: of } as BookDownload))

/** Audiobooks, listing Windward with its download in this state, and Leeward with none. */
async function atShelf(state?: Copy, windward: Book = book) {
  const app = await launch()
  await connectShelf(app, [windward, leeward])
  if (state) await report(app, state, windward)
  return app
}

const opener = (title = 'Windward', list?: string) =>
  within(bookRow(title, list)).getByRole('button', { name: new RegExp(`^${title}`) })
/** What a swipe has uncovered, wherever it is. */
const uncovered = () => Array.from(document.querySelectorAll('[data-uncovered]')).map((each) => each.getAttribute('aria-label'))
/** Every download action a row offers, swiped or not. */
const offered = (title = 'Windward', list?: string) =>
  within(bookRow(title, list))
    .getAllByRole('button')
    .map((each) => each.getAttribute('aria-label') ?? '')
    .filter((name) => name.endsWith(title) && !/^(Play|Pause) /.test(name))
/** How the book's download stands, in native code. */
const statusOf = (app: App, id = 'one') => app.native.books.statusOf(id)

describe('the status line', () => {
  it.each([
    ['downloading, of a known size', downloading, 'Downloading 43%'],
    ['downloading, of an unknown size', copy({ status: 'downloading', bytes: 12_300_000, total: null }), 'Downloading 12.3 MB'],
    ['downloading what has changed since', { ...downloading, current: false }, 'Downloading 43%'],
    ['interrupted', copy({ status: 'interrupted', bytes: 1, total: 2 }), 'Download interrupted'],
    ['failed', copy({ status: 'failed', reason: 'noSpace' }), 'Download failed'],
    ['lost', copy({ status: 'lost' }), 'Download no longer on this device'],
    ['changed', changed, 'Recording has changed'],
    ['interrupted, of what has changed since', copy({ status: 'interrupted', bytes: 1, total: 2, current: false }), 'Recording has changed'],
    ['failed, of what has changed since', copy({ status: 'failed', reason: 'other', current: false }), 'Recording has changed'],
    ['lost, of what has changed since', copy({ status: 'lost', current: false }), 'Recording has changed'],
  ])('says so of a download %s, before being offline or a place', async (_, state, text) => {
    const data = fakeDataApi()
    await data.saveBookState({ bookId: 'one', position: 1830, at: 100, finished: false })
    const app = await launch(data)
    await connectShelf(app, [book])
    await waitFor(() => expect(bookRow('Windward')).toHaveTextContent('31 min left'))
    await report(app, state)
    expect(opener()).toHaveAccessibleName(expect.stringMatching(new RegExp(`Alex Lake\\s*${text}$`)))
    await act(async () => app.device.goOffline())
    expect(opener()).toHaveAccessibleName(expect.stringMatching(new RegExp(`Alex Lake\\s*${text}$`)))
  })

  it('puts an unsupported recording first', async () => {
    await atShelf({ ...downloading, current: false }, { ...book, supported: false })
    expect(opener()).toHaveAccessibleName(expect.stringMatching(/Alex Lake\s*Unsupported recording$/))
  })

  it('announces a failure, and leaves the reason to Book details', async () => {
    const app = await atShelf(copy({ status: 'failed', reason: 'noSpace' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Download failed: Windward')
    expect(screen.queryByText(/Not enough space/)).toBeNull()
    await app.user.click(opener())
    await app.user.click(await button('Book details'))
    const details = within(screen.getByRole('dialog'))
    expect(details.getByText('Not enough space on this device to download this audiobook.')).toBeVisible()
    expect(details.getByRole('button', { name: 'Try again' })).toBeVisible()
  })
})

describe('the download action', () => {
  const actions = [
    ['Download', undefined, 'downloading'],
    ['Cancel download of', downloading, 'none'],
    ['Resume download of', copy({ status: 'interrupted', bytes: 1, total: 2 }), 'downloading'],
    ['Try again to download', copy({ status: 'failed', reason: 'other' }), 'downloading'],
    ['Download again:', copy({ status: 'lost' }), 'downloading'],
    ['Delete download of', changed, 'none'],
  ] as const

  it.each(actions)('uncovers “%s” with a swipe, which does nothing until it is tapped', async (name, state, after) => {
    const app = await atShelf(state)
    const before = statusOf(app)
    await swipe(opener(), -240)
    expect(uncovered()).toEqual([`${name} Windward`])
    expect(statusOf(app)).toBe(before)

    await tap(await button(`${name} Windward`))

    expect(statusOf(app)).toBe(after)
    expect(uncovered()).toEqual([])
    expect(statusOf(app, 'two')).toBe('none')
    expect(screen.getByRole('list', { name: 'Audiobooks' })).toBeVisible()
  })

  it.each(actions)('has “%s” as a button without a swipe', async (name, state, after) => {
    const app = await atShelf(state)
    expect(offered()).toEqual([`${name} Windward`])
    const action = await button(`${name} Windward`)
    action.focus()
    await app.user.keyboard('{Enter}')
    expect(statusOf(app)).toBe(after)
    // What it does next is under the same focus.
    expect(offered()).toEqual([document.activeElement!.getAttribute('aria-label')])
  })

  it.each([
    ['a complete, current copy', stored, book],
    ['an unsupported recording', undefined, { ...book, supported: false }],
    ['a book that can’t be downloaded', undefined, { ...book, downloadable: false }],
  ])('is not there for %s, whose row doesn’t swipe', async (_, state, windward) => {
    await atShelf(state, windward)
    expect(offered()).toEqual([])
    await swipe(opener(), -90)
    expect(uncovered()).toEqual([])
    // Nor does it stand in the way of the next row's.
    await swipe(opener('Leeward'), -90)
    expect(uncovered()).toEqual(['Download Leeward'])
  })

  it('deletes, rather than resuming, what was left of a recording that has changed', async () => {
    await atShelf(copy({ status: 'interrupted', bytes: 1, total: 2, current: false }))
    expect(offered()).toEqual(['Delete download of Windward'])
  })

  it.each([
    ['interrupted', copy({ status: 'interrupted', bytes: 1, total: 2 })],
    ['failed', copy({ status: 'failed', reason: 'other' })],
    ['lost', copy({ status: 'lost' })],
  ])('deletes, rather than trying again, what is %s of a book that can no longer be downloaded', async (_, state) => {
    const app = await atShelf(state, { ...book, downloadable: false })
    expect(offered()).toEqual(['Delete download of Windward'])
    await app.user.click(opener())
    await app.user.click(await button('Book details'))
    const options = within(within(screen.getByRole('dialog')).getByRole('group', { name: /^Download options/ }))
    expect(options.getAllByRole('button').map((each) => each.textContent)).toEqual([
      expect.stringMatching(/^(Cancel download|Dismiss)$/),
    ])
  })

  it('is on the books in In Progress too, which hold nothing else for downloads', async () => {
    const data = fakeDataApi()
    await data.saveBookState({ bookId: 'one', position: 60, at: 100, finished: false })
    const app = await launch(data)
    await connectShelf(app, [book, leeward])
    expect(screen.queryByRole('group', { name: /^Download options/ })).toBeNull()
    await app.user.click(screen.getByRole('tab', { name: 'In Progress' }))
    const list = 'Audiobooks in progress'
    await screen.findByRole('list', { name: list })
    await swipe(opener('Windward', list), -90)
    await tap(await button('Download Windward'))
    expect(statusOf(app)).toBe('downloading')
    expect(offered('Windward', list)).toEqual(['Cancel download of Windward'])
    expect(screen.queryByRole('group', { name: /^Download options/ })).toBeNull()
  })

  it('leaves a podcast’s download alone', async () => {
    const data = fakeDataApi()
    data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
    const app = await launch(data)
    await openExampleShow(app.user)
    await download(app, first.title, episodeRow(first.title), 2_000_000)
    await connectShelf(app, [book])
    await swipe(opener(), -90)
    await tap(await button('Download Windward'))
    await swipe(opener(), -90)
    await tap(await button('Cancel download of Windward'))
    await report(app, changed)
    await swipe(opener(), -90)
    await tap(await button('Delete download of Windward'))
    await app.user.click(await button('Downloads'))
    expect(await screen.findByText('2.0 MB used on this device')).toBeVisible()
    await openLibrary(app.user)
  })
})

describe('an open row', () => {
  it('closes as another is swiped, so that one is open at a time', async () => {
    await atShelf()
    await swipe(opener(), -90)
    await swipe(opener('Leeward'), -90)
    expect(uncovered()).toEqual(['Download Leeward'])
  })

  it.each([
    ['itself', () => opener()],
    ['its ring', () => screen.getByRole('button', { name: /^Play Windward/ })],
    ['another row', () => opener('Leeward')],
    ['another ring', () => screen.getByRole('button', { name: /^Play Leeward/ })],
    ['another segment', () => screen.getByRole('tab', { name: 'Podcasts' })],
  ])('closes on a tap on %s, which does nothing else', async (_, target) => {
    const app = await atShelf()
    await swipe(opener(), -90)
    await tap(target())
    expect(uncovered()).toEqual([])
    expect(app.native.audio.loaded).toBeNull()
    expect(statusOf(app)).toBe('none')
    expect(screen.getByRole('list', { name: 'Audiobooks' })).toBeVisible()
  })

  it.each([
    ['the page scrolls', () => void fireEvent.scroll(window)],
    ['the app is hidden', (app: App) => setIphoneVisibility(app, 'hidden')],
    ['what it would do changes', (app: App) => report(app, copy({ status: 'interrupted', bytes: 1, total: 2 }))],
  ])('closes when %s, even under a finger, which then does nothing', async (_, happen) => {
    const app = await atShelf(downloading)
    await swipe(opener(), -90)
    const on = await button('Cancel download of Windward')
    down(on)
    await happen(app)
    expect(uncovered()).toEqual([])
    expect(await up(on)).toBe(false)
    expect(statusOf(app)).not.toBe('none')
  })

  it('stays open while its download goes on', async () => {
    const app = await atShelf(downloading)
    await swipe(opener(), -90)
    await report(app, { ...downloading, bytes: 500_000 } as Copy)
    expect(bookRow('Windward')).toHaveTextContent('Downloading 50%')
    expect(uncovered()).toEqual(['Cancel download of Windward'])
  })
})

it('neither opens the book nor pulls to refresh with a swipe, and leaves scrolling to the page', async () => {
  const app = await atShelf()
  const on = opener()
  down(on)
  expect(move(on, -14, 12)).toBe(false)
  expect(move(on, -60, 200)).toBe(false)
  expect(document.querySelector('.pull-refresh')).not.toHaveClass('following')
  await up(on, -60, 200)
  expect(uncovered()).toEqual(['Download Windward'])
  expect(app.native.audio.loaded).toBeNull()
  await tap(on)

  down(on)
  expect(move(on, -5, -12)).toBe(true)
  expect(move(on, -90, -12)).toBe(true)
  await up(on, -90, -12)
  expect(uncovered()).toEqual([])
})

it.each([
  ['slides shut', false],
  ['shuts at once, with less motion asked for', true],
])('%s', async (_, reduced) => {
  stubReducedMotion(reduced)
  Element.prototype.animate = () => ({ cancel() {} }) as unknown as Animation
  await atShelf()
  await swipe(opener(), -90)
  await tap(opener('Leeward'))
  expect(uncovered()).toEqual([])
  const shown = () => document.querySelectorAll('.book-action.behind')
  expect(shown()).toHaveLength(reduced ? 0 : 1)
  await waitFor(() => expect(shown()).toHaveLength(0))
})
