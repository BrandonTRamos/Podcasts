import { act, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Observer } from './services'
import { book, bookRow, bookTitles, connectShelf, launch as open } from './test/books'
import { type FakeDataApi, fakeDataApi } from './test/fakes'
import { download } from './test/nativePlayback'
import { first, rome, second, show, third } from './test/shows'
import { openExampleShow, openLibrary } from './test/ui'

// What the pieces every screen shares do: the way onward from an empty screen, tabs, filters, rows and loading.

/** A backend holding one show of three episodes, each longer than half an hour. */
function library(state: Partial<Record<'first' | 'second' | 'third', { played?: boolean; queueOrder?: number; addedAt?: string }>> = {}) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  data.ingest(podcastId, [{ ...first, id: 'first' }, { ...second, id: 'second' }, { ...third, id: 'third' }])
  for (const [episodeId, change] of Object.entries(state)) {
    data.seedEpisodeState({ episodeId, podcastId, positionSeconds: 0, played: false, ...change })
  }
  return data
}

async function launch(data: FakeDataApi = fakeDataApi()) {
  const app = await open(data)
  await screen.findByRole('heading', { level: 1, name: 'Latest' })
  return app
}

const section = (name: string) => within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name })

async function expectSection(name: string) {
  await screen.findByRole('heading', { level: 1, name })
  expect(section(name)).toHaveAttribute('aria-current', 'page')
}

const filter = (group: string, name: string) => within(screen.getByRole('group', { name: group })).getByRole('button', { name })

/** The titles of the episodes in the list named `name`, in order. */
const titlesIn = (name: string) =>
  within(screen.getByRole('list', { name })).getAllByRole('heading')
    .filter((heading) => within(heading).queryByRole('button'))
    .map((heading) => heading.textContent)

describe('an empty screen', () => {
  it('leads from Latest with no episodes to Search', async () => {
    const { user } = await launch()
    await screen.findByText('No episodes yet.')

    await user.click(screen.getByRole('button', { name: 'Find a podcast' }))

    await expectSection('Search')
  })

  it('leads from a Library with no podcasts to Search', async () => {
    const { user } = await launch()
    await openLibrary(user)
    await screen.findByText('No podcasts yet.')

    await user.click(screen.getByRole('button', { name: 'Find a podcast' }))

    await expectSection('Search')
  })

  it('leads from In Progress with nothing started to Latest', async () => {
    const { user } = await launch(library())
    await openLibrary(user)
    await user.click(screen.getByRole('tab', { name: 'In Progress' }))
    await screen.findByText('Nothing in progress. Episodes you start and don’t finish show here.')

    await user.click(screen.getByRole('button', { name: 'Browse Latest' }))

    await expectSection('Latest')
    await screen.findByRole('list', { name: 'Latest episodes' })
  })

  it('leads from Downloads with nothing stored to Latest', async () => {
    const { user } = await launch(library())
    await user.click(section('Downloads'))
    await screen.findByText('Nothing is downloaded to this device.')

    await user.click(screen.getByRole('button', { name: 'Go to Latest' }))

    await expectSection('Latest')
    await screen.findByRole('list', { name: 'Latest episodes' })
  })

  it.each([
    ['Favorites', 'No episodes from your favorites.'],
    ['Under 30 min', 'No episodes under 30 minutes.'],
  ])('shows every episode again when the %s filter matches none', async (name, words) => {
    const { user } = await launch(library())
    await user.click(await screen.findByRole('button', { name }))
    expect(screen.getByText(words)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show all' }))

    expect(filter('Quick filters', 'All')).toHaveAttribute('aria-pressed', 'true')
    expect(filter('Quick filters', name)).toHaveAttribute('aria-pressed', 'false')
    expect(titlesIn('Latest episodes')).toEqual([third.title, second.title, first.title])
    expect(screen.queryByRole('button', { name: 'Show all' })).not.toBeInTheDocument()
  })

  it('leaves the keyboard’s focus on the filter chosen after Show all', async () => {
    const { user } = await launch(library())
    await user.click(await screen.findByRole('button', { name: 'Favorites' }))
    screen.getByRole('button', { name: 'Show all' }).focus()

    await user.keyboard('{Enter}')

    expect(filter('Quick filters', 'All')).toHaveFocus()
  })

  it('offers no way onward under audiobooks in progress', async () => {
    const data = library()
    await data.saveBookState({ bookId: book.id, position: 600, at: 100, finished: false })
    const app = await launch(data)
    await connectShelf(app, [book])

    await app.user.click(screen.getByRole('tab', { name: 'In Progress' }))

    await screen.findByText('No episodes in progress.')
    expect(screen.queryByRole('button', { name: 'Browse Latest' })).not.toBeInTheDocument()
  })
})

/** The tabs of the list named `name`, and which of them is chosen. */
function tabsOf(name: string) {
  const tabs = within(screen.getByRole('tablist', { name })).getAllByRole('tab')
  return {
    names: tabs.map((tab) => tab.textContent),
    chosen: tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.textContent),
  }
}

describe('tabs within a screen', () => {
  it('switch Library’s views by tap, Enter and Space', async () => {
    const { user } = await launch(library())
    await openLibrary(user)
    await screen.findByRole('list', { name: 'Podcasts' })
    expect(tabsOf('Library view')).toEqual({ names: ['Podcasts', 'Audiobooks', 'In Progress'], chosen: ['Podcasts'] })

    await user.click(screen.getByRole('tab', { name: 'Audiobooks' }))
    expect(tabsOf('Library view').chosen).toEqual(['Audiobooks'])
    await screen.findByRole('button', { name: 'Connect Audiobookshelf' })

    await user.tab()
    expect(screen.getByRole('tab', { name: 'In Progress' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(tabsOf('Library view').chosen).toEqual(['In Progress'])
    await screen.findByText(/^Nothing in progress/)

    screen.getByRole('tab', { name: 'Podcasts' }).focus()
    await user.keyboard(' ')
    expect(tabsOf('Library view').chosen).toEqual(['Podcasts'])
    await screen.findByRole('list', { name: 'Podcasts' })
  })

  it('switch a podcast’s lists by tap and keyboard', async () => {
    const { user } = await launch(library({ first: { addedAt: '2026-11-20T08:00:00.000Z' } }))
    await openExampleShow(user)
    expect(tabsOf('Episodes shown')).toEqual({ names: ['Episodes', 'Recently Added'], chosen: ['Episodes'] })

    await user.click(screen.getByRole('tab', { name: 'Recently Added' }))
    expect(tabsOf('Episodes shown').chosen).toEqual(['Recently Added'])
    expect(titlesIn('Recently added')).toContain(first.title)

    await user.tab({ shift: true })
    expect(screen.getByRole('tab', { name: 'Episodes' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(tabsOf('Episodes shown').chosen).toEqual(['Episodes'])
    expect(titlesIn('Episodes')).toEqual([third.title, second.title, first.title])
  })
})

describe('filters', () => {
  const chosen = (group: string) =>
    within(screen.getByRole('group', { name: group })).getAllByRole('button', { pressed: true }).map((one) => one.textContent)

  it('narrow Latest, one at a time', async () => {
    const { user } = await launch(library({ second: { played: true } }))
    await screen.findByRole('list', { name: 'Latest episodes' })
    expect(chosen('Quick filters')).toEqual(['All'])

    await user.click(filter('Quick filters', 'Unplayed'))
    expect(chosen('Quick filters')).toEqual(['Unplayed'])
    expect(titlesIn('Latest episodes')).toEqual([third.title, first.title])

    filter('Quick filters', 'All').focus()
    await user.keyboard('{Enter}')
    expect(chosen('Quick filters')).toEqual(['All'])
    expect(titlesIn('Latest episodes')).toEqual([third.title, second.title, first.title])
  })

  it('narrow a podcast’s episodes', async () => {
    const { user } = await launch(library({ second: { played: true } }))
    await openExampleShow(user)

    await user.click(filter('Filter episodes', 'Unplayed'))
    expect(chosen('Filter episodes')).toEqual(['Unplayed'])
    expect(titlesIn('Episodes')).toEqual([third.title, first.title])

    await user.click(filter('Filter episodes', 'All'))
    expect(titlesIn('Episodes')).toEqual([third.title, second.title, first.title])
  })

  it('narrow audiobooks', async () => {
    const data = library()
    await data.saveBookState({ bookId: book.id, position: 3660, at: 100, finished: true })
    const app = await launch(data)
    await connectShelf(app, [book, { ...book, id: 'two', title: 'Half Light' }])

    await app.user.click(filter('Filter audiobooks', 'Finished'))
    expect(chosen('Filter audiobooks')).toEqual(['Finished'])
    expect(bookTitles()).toEqual([book.title])
  })
})

/** Whether assistive technology is given these words. */
const spoken = (words: HTMLElement) => words.closest('[aria-hidden="true"], [hidden]') === null

describe('the marks in a row', () => {
  it('keep their words for assistive technology', async () => {
    const app = await launch(library({ second: { queueOrder: 1 } }))
    const latest = await screen.findByRole('list', { name: 'Latest episodes' })
    const row = within(latest).getByRole('heading', { name: second.title }).closest('li')!
    await download(app, second.title, row)

    expect(spoken(within(row).getByText('Queued'))).toBe(true)
    expect(spoken(within(row).getByText('Downloaded'))).toBe(true)
    expect(row).toHaveTextContent(/Downloaded.*Queued/)
  })

  it('keep their words in a book’s row too', async () => {
    const app = await launch()
    await connectShelf(app, [book])
    await act(async () => app.native.books.report({ book, current: true, status: 'downloaded', bytes: 1_000_000 }))

    expect(within(bookRow(book.title)).getByRole('button', { name: /^Windward.*Downloaded/ })).toBeInTheDocument()
  })
})

describe('a list that is loading', () => {
  /** Holds back what `observe` tells until released. */
  function hold<T>(observe: (observer: Observer<T>) => () => void) {
    const held: (() => void)[] = []
    return {
      observe(observer: Observer<T>) {
        let stop: (() => void) | undefined
        held.push(() => (stop = observe(observer)))
        return () => stop?.()
      },
      release: () => act(async () => held.forEach((start) => start())),
    }
  }

  it('says so on Latest until its episodes arrive', async () => {
    const data = library()
    const latest = hold(data.observeLatestEpisodes)
    data.observeLatestEpisodes = latest.observe
    await launch(data)

    expect(spoken(screen.getByText('Loading episodes…'))).toBe(true)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find a podcast' })).not.toBeInTheDocument()

    await latest.release()
    await screen.findByRole('list', { name: 'Latest episodes' })
    expect(screen.queryByText('Loading episodes…')).not.toBeInTheDocument()
  })

  it('says so in Library until its podcasts arrive', async () => {
    const data = library()
    const podcasts = hold(data.observePodcasts)
    data.observePodcasts = podcasts.observe
    const { user } = await launch(data)
    await openLibrary(user)

    expect(spoken(screen.getByText('Loading…'))).toBe(true)
    expect(screen.queryByRole('button', { name: 'Find a podcast' })).not.toBeInTheDocument()

    await podcasts.release()
    await screen.findByRole('list', { name: 'Podcasts' })
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument()
  })

  it('announces it in Search until the chart arrives', async () => {
    const data = library()
    data.listInDirectory(rome)
    data.holdCharts()
    const { user } = await launch(data)
    await user.click(section('Search'))

    expect(screen.getByRole('status')).toHaveTextContent('Loading top shows…')

    await act(async () => data.releaseCharts())
    await screen.findByRole('list', { name: 'Top shows' })
    expect(screen.queryByText('Loading top shows…')).not.toBeInTheDocument()
  })
})
