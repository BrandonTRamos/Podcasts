import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { book, bookRow, booksTab, bookTitles, button, connectShelf, launch } from './test/books'
import { fakeDataApi } from './test/fakes'
import { openLibrary, plays } from './test/ui'

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

const named = (id: string, title: string, more = {}) => ({ ...book, id, title, ...more })
const filters = () => screen.getByRole('group', { name: 'Filter audiobooks' })
const filter = (name: string) => within(filters()).getByRole('button', { name })
const chosen = () => within(filters()).getAllByRole('button', { pressed: true }).map((one) => one.textContent)

it('narrows the list to books not started, downloaded or finished, one filter at a time, in the list’s order', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: 'started', position: 600, at: 100, finished: false })
  await data.saveBookState({ bookId: 'done-first', position: 3660, at: 200, finished: true })
  await data.saveBookState({ bookId: 'done-last', position: 3660, at: 300, finished: true })
  await data.saveBookState({ bookId: 'odd-done', position: 3660, at: 400, finished: true })
  const app = await launch(data)
  const changed = named('changed', 'Changed')
  const doneFirst = named('done-first', 'Finished first')
  const started = named('started', 'Started')
  const odd = named('odd', 'Odd format', { supported: false })
  await connectShelf(app, [
    doneFirst, named('fresh', 'Fresh'), odd, changed, started, named('done-last', 'Finished last'),
    named('odd-done', 'Odd finished', { supported: false }),
  ])
  await act(async () => {
    for (const stored of [doneFirst, started, odd]) {
      app.native.books.report({ book: stored, current: true, status: 'downloaded', bytes: 1_000_000 })
    }
    app.native.books.report({ book: changed, current: false, status: 'downloaded', bytes: 1_000_000 })
  })
  const all = ['Started', 'Fresh', 'Odd format', 'Changed', 'Odd finished', 'Finished last', 'Finished first']
  await waitFor(() => expect(bookTitles()).toEqual(all))
  expect(within(filters()).getAllByRole('button').map((one) => one.textContent)).toEqual(['All', 'Not started', 'Downloaded', 'Finished'])
  expect(chosen()).toEqual(['All'])
  await app.user.click(filter('Not started'))
  expect(chosen()).toEqual(['Not started'])
  expect(bookTitles()).toEqual(['Fresh', 'Changed'])
  await app.user.click(filter('Downloaded'))
  expect(chosen()).toEqual(['Downloaded'])
  expect(bookTitles()).toEqual(['Started', 'Finished first'])
  await app.user.click(filter('Finished'))
  expect(chosen()).toEqual(['Finished'])
  expect(bookTitles()).toEqual(['Finished last', 'Finished first'])
  await app.user.click(filter('All'))
  expect(bookTitles()).toEqual(all)
})

it('says so when a filter has no books', async () => {
  const data = fakeDataApi()
  await data.saveBookState({ bookId: 'one', position: 600, at: 100, finished: false })
  const app = await launch(data)
  await connectShelf(app, [book, named('odd', 'Odd format', { supported: false })])
  await waitFor(() => expect(bookRow('Windward')).toHaveTextContent('left'))
  for (const [name, message] of [
    ['Not started', 'No books left to start.'],
    ['Downloaded', 'No downloaded books.'],
    ['Finished', 'No finished books.'],
  ]) {
    await app.user.click(filter(name))
    expect(screen.getByText(message)).toBeVisible()
    expect(screen.queryByRole('list', { name: 'Audiobooks' })).toBeNull()
  }
  await app.user.click(filter('All'))
  expect(bookTitles()).toEqual(['Windward', 'Odd format'])
  expect(screen.queryByText(/^No /)).toBeNull()
})

it('moves books between filters as they are played, finished and downloaded', async () => {
  const app = await launch()
  await connectShelf(app, [book, named('two', 'Leeward')])
  await app.user.click(filter('Not started'))
  expect(bookTitles()).toEqual(['Windward', 'Leeward'])
  await app.user.click(within(bookRow('Windward')).getByRole('button', { name: plays('Windward') }))
  await act(async () => app.native.audio.playTo(60, 3660))
  await act(async () => app.native.audio.useControl('pause'))
  await waitFor(() => expect(bookTitles()).toEqual(['Leeward']))

  await app.user.click(filter('Finished'))
  expect(screen.getByText('No finished books.')).toBeVisible()
  await act(async () => app.native.audio.playToEnd())
  await waitFor(() => expect(bookTitles()).toEqual(['Windward']))

  await app.user.click(filter('Downloaded'))
  expect(screen.getByText('No downloaded books.')).toBeVisible()
  await act(async () => app.native.books.report({ book: named('two', 'Leeward'), current: true, status: 'downloading', bytes: 1, total: 10 }))
  expect(screen.getByText('No downloaded books.')).toBeVisible()
  await act(async () => app.native.books.report({ book: named('two', 'Leeward'), current: true, status: 'downloaded', bytes: 10 }))
  expect(bookTitles()).toEqual(['Leeward'])
})

it('keeps the filter through another segment and another tab, but not a fresh launch', async () => {
  const app = await launch()
  await connectShelf(app, [book])
  await app.user.click(filter('Finished'))
  await app.user.click(screen.getByRole('tab', { name: 'In Progress' }))
  expect(screen.queryByRole('group', { name: 'Filter audiobooks' })).toBeNull()
  await app.user.click(booksTab())
  expect(chosen()).toEqual(['Finished'])
  await app.user.click(await button('Queue'))
  expect(screen.queryByRole('group', { name: 'Filter audiobooks' })).toBeNull()
  await openLibrary(app.user)
  expect(chosen()).toEqual(['Finished'])
  await app.relaunch()
  await screen.findByRole('group', { name: 'Filter audiobooks' })
  expect(chosen()).toEqual(['All'])
  expect(bookTitles()).toEqual(['Windward'])
})

it('has no filters without a connection or with no books', async () => {
  const app = await launch()
  await openLibrary(app.user)
  await app.user.click(booksTab())
  await button('Connect Audiobookshelf')
  expect(screen.queryByRole('group', { name: 'Filter audiobooks' })).toBeNull()
  app.native.books.pages = [[]]
  await app.user.click(await button('Connect Audiobookshelf'))
  expect(await screen.findByText(/^No audiobooks yet/)).toBeVisible()
  expect(screen.queryByRole('group', { name: 'Filter audiobooks' })).toBeNull()
})
