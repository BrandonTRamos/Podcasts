import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { book, bookRow, booksTab, bookTitles, button, connectShelf, launch } from './test/books'
import { fakeDataApi } from './test/fakes'
import { first, second, show } from './test/shows'
import { chooseAction, episodeRow, miniPlayer, openExampleShow, openLibrary, pauses, plays } from './test/ui'

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

const named = (id: string, title: string, more = {}) => ({ ...book, id, title, ...more })
const ring = (title: string, list?: string) => within(bookRow(title, list)).getByRole('button', { name: plays(title) })
const open = (title: string, list?: string) => within(bookRow(title, list)).getByRole('button', { name: new RegExp(`^${title}`) })

it('lists started books first, then books not started, then finished ones, and reorders as places change', async () => {
  const data = fakeDataApi()
  const place = (bookId: string, position: number, at: number, finished = false) =>
    data.saveBookState({ bookId, position, at, finished })
  await place('older', 600, 100)
  await place('rewound', 0, 200)
  await place('done-first', 3660, 300, true)
  await place('done-last', 3660, 400, true)
  const app = await launch(data)
  await connectShelf(app, [
    named('done-first', 'Finished first'),
    named('fresh', 'Not started'),
    named('older', 'Started earlier'),
    named('odd', 'Odd format', { supported: false }),
    named('done-last', 'Finished last'),
    named('fresh-two', 'Also not started'),
    named('rewound', 'Rewound'),
  ])
  await waitFor(() => expect(bookTitles()).toEqual([
    'Rewound', 'Started earlier', 'Not started', 'Odd format', 'Also not started', 'Finished last', 'Finished first',
  ]))
  expect(screen.queryByText('Continue listening')).toBeNull()
  await app.user.click(ring('Also not started'))
  await act(async () => app.native.audio.playTo(60, 3660))
  await act(async () => app.native.audio.useControl('pause'))
  expect(bookTitles().slice(0, 3)).toEqual(['Also not started', 'Rewound', 'Started earlier'])
})

it('says how much is left or how long each book is, and never offers to play an unsupported one', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: 'started', position: 1830, at: 100, finished: false })
  await data.saveBookState({ bookId: 'done', position: 3660, at: 100, finished: true })
  await data.saveBookState({ bookId: 'endless', position: 30, at: 50, finished: false })
  const app = await launch(data)
  await connectShelf(app, [
    named('started', 'Started'),
    named('fresh', 'Fresh', { duration: 77_400 }),
    named('unknown', 'Mystery', { duration: 0 }),
    named('endless', 'Endless', { duration: 0 }),
    named('odd', 'Odd', { supported: false, cover: undefined }),
    named('done', 'Done'),
  ])
  await waitFor(() => expect(bookRow('Started')).toHaveTextContent('31 min left'))
  expect(bookRow('Started')).toHaveTextContent('Alex Lake')
  expect(ring('Started')).toHaveAccessibleName('Play Started, 31 min left')
  expect(bookRow('Fresh')).toHaveTextContent('21 hr 30 min')
  expect(ring('Fresh')).toHaveAccessibleName('Play Fresh, 21 hr 30 min')
  expect(bookRow('Mystery')).toHaveTextContent('Unknown duration')
  expect(ring('Mystery')).toHaveAccessibleName('Play Mystery')
  expect(bookRow('Endless')).toHaveTextContent('Unknown duration')
  expect(bookRow('Odd')).toHaveTextContent('Unsupported recording')
  expect(within(bookRow('Odd')).getAllByRole('button')).toHaveLength(1)
  await app.user.click(open('Odd'))
  expect(await screen.findByRole('dialog', { name: 'Odd' })).toBeVisible()
  expect(app.native.audio.loaded).toBeNull()
})

it('plays from the saved place without leaving the list, then pauses with the same button', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: 'one', position: 915.25, at: 100, finished: false })
  const app = await launch(data)
  await connectShelf(app, [book, named('two', 'Leeward')])
  await waitFor(() => expect(bookRow('Windward')).toHaveTextContent('46 min left'))
  await app.user.click(ring('Windward'))
  expect(app.native.audio.loaded).toMatchObject({ book: { id: 'one' }, position: 915.25, status: 'waiting' })
  expect(booksTab()).toHaveAttribute('aria-selected', 'true')
  expect(miniPlayer()).toHaveTextContent('Windward')
  await act(async () => app.native.audio.playTo(1000, 3660))
  const pause = within(bookRow('Windward')).getByRole('button', { name: pauses('Windward') })
  expect(within(bookRow('Leeward')).queryByRole('button', { name: /^Pause/ })).toBeNull()
  await app.user.click(pause)
  expect(app.native.audio.loaded).toMatchObject({ position: 1000, status: 'paused' })
  await app.user.click(ring('Windward'))
  expect(app.native.audio.loaded).toMatchObject({ position: 1000, status: 'waiting' })
  await app.user.click(ring('Leeward'))
  expect(app.native.audio.loaded).toMatchObject({ book: { id: 'two' }, position: 0, status: 'waiting' })
  expect(app.native.changes.stored.findLast((change) => change.kind === 'book' && change.bookId === 'one')).toMatchObject({ position: 1000 })
  expect(booksTab()).toHaveAttribute('aria-selected', 'true')
})

it('keeps the episode’s place and the queue when a ring starts a book', async () => {
  const data = fakeDataApi()
  const [episodeId] = data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second])
  const app = await launch(data)
  const { user, native } = app
  await openExampleShow(user)
  await chooseAction(user, episodeRow(second.title), 'Add to queue')
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  await act(async () => native.audio.playTo(128.5, 2700))
  await connectShelf(app, [book])
  await user.click(ring('Windward'))
  expect(native.audio.loaded).toMatchObject({ book: { id: 'one' }, status: 'waiting' })
  expect(data.savedState(episodeId)).toMatchObject({ positionSeconds: 128.5 })
  expect(native.audio.queue.map(({ episode }) => episode.title)).toEqual([second.title])
})

it('opens a book paused from the rest of its row', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: 'one', position: 915.25, at: 100, finished: false })
  const app = await launch(data)
  await connectShelf(app, [book])
  await waitFor(() => expect(bookRow('Windward')).toHaveTextContent('46 min left'))
  await app.user.click(open('Windward'))
  expect(await screen.findByRole('heading', { level: 1, name: 'Windward' })).toBeVisible()
  expect(app.native.audio.loaded).toMatchObject({ position: 915.25, status: 'paused' })
})

it('replays a finished book only from Now Playing', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: 'one', position: 3660, at: 100, finished: true })
  const app = await launch(data)
  await connectShelf(app, [book])
  await waitFor(() => expect(bookRow('Windward')).toHaveTextContent('Finished'))
  expect(screen.queryByRole('button', { name: /^(Play|Replay)/ })).toBeNull()
  await app.user.click(open('Windward'))
  expect(app.native.audio.loaded).toMatchObject({ status: 'paused' })
  await app.user.click(await button('Replay'))
  expect(app.native.audio.loaded).toMatchObject({ position: 0, status: 'waiting' })
})

it('offline, plays only books with a complete current copy but still opens every row', async () => {
  const app = await launch()
  const stored = named('stored', 'Stored')
  const changed = named('changed', 'Changed')
  await connectShelf(app, [book, stored, changed])
  await act(async () => {
    app.native.books.report({ book: stored, current: true, status: 'downloaded', bytes: 1_000_000 })
    app.native.books.report({ book: changed, current: false, status: 'downloaded', bytes: 1_000_000 })
  })
  expect(within(bookRow('Stored')).getByText('Downloaded')).toBeInTheDocument()
  expect(within(bookRow('Stored')).queryByRole('group')).toBeNull()
  expect(within(bookRow('Changed')).queryByText('Downloaded')).toBeNull()
  expect(within(bookRow('Changed')).getByRole('button', { name: 'Delete download' })).toBeEnabled()
  expect(within(bookRow('Windward')).getByRole('button', { name: 'Download' })).toBeEnabled()
  await act(async () => app.device.goOffline())
  expect(bookRow('Windward')).toHaveTextContent('Not available offline')
  expect(ring('Windward')).toBeDisabled()
  expect(ring('Changed')).toBeDisabled()
  expect(bookRow('Stored')).toHaveTextContent('1 hr 1 min')
  await app.user.click(ring('Stored'))
  expect(app.native.audio.loaded).toMatchObject({ book: { id: 'stored' }, status: 'waiting' })
  await app.user.click(open('Windward'))
  expect(await screen.findByRole('heading', { level: 1, name: 'Windward' })).toBeVisible()
})

it('can still pause a book that was playing when the phone went offline', async () => {
  const app = await launch()
  await connectShelf(app, [book])
  await app.user.click(ring('Windward'))
  await act(async () => app.native.audio.playTo(60, 3660))
  await act(async () => app.device.goOffline())
  await app.user.click(within(bookRow('Windward')).getByRole('button', { name: pauses('Windward') }))
  expect(app.native.audio.loaded).toMatchObject({ status: 'paused' })
})

it('uses the same rows in In Progress, for unfinished books only', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: 'one', position: 915.25, at: 100, finished: false })
  await data.saveBookState({ bookId: 'two', position: 3660, at: 200, finished: true })
  const app = await launch(data)
  await connectShelf(app, [book, named('two', 'Leeward'), named('three', 'Ashore')])
  await waitFor(() => expect(bookRow('Leeward')).toHaveTextContent('Finished'))
  await app.user.click(screen.getByRole('tab', { name: 'In Progress' }))
  const list = 'Audiobooks in progress'
  await screen.findByRole('list', { name: list })
  expect(bookTitles(list)).toEqual(['Windward'])
  expect(screen.getByRole('heading', { name: 'Audiobooks' })).toBeVisible()
  await app.user.click(ring('Windward', list))
  expect(app.native.audio.loaded).toMatchObject({ position: 915.25, status: 'waiting' })
  expect(within(bookRow('Windward', list)).getByRole('button', { name: 'Pause Windward, 46 min left' })).toBeEnabled()
  expect(screen.getByRole('tab', { name: 'In Progress' })).toHaveAttribute('aria-selected', 'true')
})

it('stays on the list when a ring plays after iOS ended the app with a book open', async () => {
  const app = await launch()
  await connectShelf(app, [book])
  await app.user.click(open('Windward'))
  fireEvent.change(await screen.findByRole('slider', { name: 'Seek' }), { target: { value: 600 } })
  const next = await app.relaunch()
  await screen.findByRole('list', { name: 'Audiobooks' })
  await app.user.click(ring('Windward'))
  expect(next.audio.loaded).toMatchObject({ position: 600, status: 'waiting' })
  expect(booksTab()).toBeVisible()
  expect(screen.queryByRole('heading', { level: 1, name: 'Windward' })).toBeNull()
})

it('leaves a trailing “Unabridged” off everywhere but Book details', async () => {
  const app = await launch()
  const { user, native } = app
  const windward = named('one', 'Windward (Unabridged)')
  await connectShelf(app, [
    windward,
    named('two', 'Leeward [UNABRIDGED]'),
    named('three', 'Ashore (Abridged)'),
    named('four', 'The (Unabridged) Truth'),
  ])
  expect(bookTitles()).toEqual(['Windward', 'Leeward', 'Ashore (Abridged)', 'The (Unabridged) Truth'])
  expect(await within(bookRow('Windward')).findByRole('img', { name: 'Windward cover' })).toBeVisible()
  expect(screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toContain('Download options for Windward')
  await act(async () => native.books.report({ book: windward, current: true, status: 'downloaded', bytes: 1_000_000 }))
  await user.click(open('Windward'))
  expect(await screen.findByRole('heading', { level: 1, name: 'Windward' })).toBeVisible()
  // The native player, and so the lock screen, keeps the whole title.
  expect(native.audio.loaded?.book?.title).toBe('Windward (Unabridged)')
  await user.click(await button('Book details'))
  expect(screen.getByRole('dialog', { name: 'Windward (Unabridged)' })).toBeVisible()
  await user.click(await button('Close'))
  await user.click(await button('Close now playing'))
  expect(within(miniPlayer()).getByText('Windward')).toBeVisible()
  await user.click(await button('Downloads'))
  const downloads = within(await screen.findByRole('list', { name: 'Audiobook downloads' }))
  expect(downloads.getByRole('button', { name: 'Windward' })).toBeVisible()
  expect(screen.queryByText(/unabridged/i)).toBeNull()
  await openLibrary(user)
})
