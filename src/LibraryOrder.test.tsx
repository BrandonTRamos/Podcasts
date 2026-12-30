import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { inListOrder, placementsFor } from './categories'
import type { Podcast } from './services'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { fingerAt, holdAndDrag, holdAndMove, letGo, on, pastTheEndOf, shownIn, stubLibraryGrid } from './test/libraryGrid'
import { hold, openLibrary, setIphoneVisibility, stubReducedMotion } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

function podcast(id: string, title: string, libraryOrder: number | null = null): Podcast {
  return { id, title, author: null, artworkUrl: null, description: null, lastFetchedAt: null, lastFetchError: null, categoryId: null, libraryOrder, favoriteOrder: null }
}

describe('the order of a list of podcasts', () => {
  it('puts those placed by hand first, lowest first, then the rest by title', () => {
    const list = [podcast('a', 'Alpha'), podcast('b', 'Bravo', 2), podcast('c', 'Charlie'), podcast('d', 'Delta', 1)]
    expect(inListOrder(list).map((p) => p.title)).toEqual(['Delta', 'Bravo', 'Alpha', 'Charlie'])
  })
})

describe('placing a podcast in a list', () => {
  const placed = [podcast('a', 'Alpha', 1), podcast('b', 'Bravo', 2), podcast('c', 'Charlie', 3)]

  it('takes one write between two placed neighbours', () => {
    expect(placementsFor(placed, 'x', 1)).toEqual([{ podcastId: 'x', libraryOrder: 1.5 }])
  })

  it('goes before the first, or after the last, in one write', () => {
    expect(placementsFor(placed, 'x', 0)).toEqual([{ podcastId: 'x', libraryOrder: 0 }])
    expect(placementsFor(placed, 'x', 3)).toEqual([{ podcastId: 'x', libraryOrder: 4 }])
  })

  it('first of a list never placed by hand takes one write', () => {
    const unplaced = [podcast('a', 'Alpha'), podcast('b', 'Bravo')]
    expect(placementsFor(unplaced, 'x', 0)).toEqual([{ podcastId: 'x', libraryOrder: 1 }])
  })

  it('numbers those before it afresh when they have no place yet', () => {
    const unplaced = [podcast('a', 'Alpha'), podcast('b', 'Bravo'), podcast('c', 'Charlie')]
    expect(placementsFor(unplaced, 'x', 2)).toEqual([
      { podcastId: 'a', libraryOrder: 1 },
      { podcastId: 'b', libraryOrder: 2 },
      { podcastId: 'x', libraryOrder: 3 },
    ])
  })

  it('leaves out the podcast itself when moving it within its list', () => {
    expect(placementsFor([...placed, podcast('x', 'X-ray', 4)], 'x', 0)).toEqual([{ podcastId: 'x', libraryOrder: 0 }])
  })

  it('numbers the list afresh when its neighbours are too close to split', () => {
    const close = [podcast('a', 'Alpha', 1), podcast('b', 'Bravo', 1 + Number.EPSILON)]
    expect(placementsFor(close, 'x', 1)).toEqual([
      { podcastId: 'x', libraryOrder: 2 },
      { podcastId: 'b', libraryOrder: 3 },
    ])
  })
})

/** Opens TinCan with the owner signed in, on their library. */
async function launch(data: ReturnType<typeof fakeDataApi>) {
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, device, native })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  return { user, native }
}

const toggle = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, \\d+ podcasts?$`) })

function titlesIn(list: string) {
  return within(screen.getByRole('list', { name: list }))
    .getAllByRole('listitem')
    .map((item) => item.querySelector('.podcast-title')?.textContent)
}

const rowOf = (title: string) => screen.getByText(title).closest('li')!

/** A library with no categories, holding these podcasts. */
function backendWith(titles: string[]) {
  const data = fakeDataApi()
  for (const title of titles) data.seedPodcast(addressOf(title), { title })
  return data
}

const addressOf = (title: string) => `https://feeds.example.com/${title}.xml`

/** Puts podcasts in a new category. */
async function categorize(data: ReturnType<typeof fakeDataApi>, name: string, titles: string[]) {
  const category = data.seedCategory(name)
  for (const title of titles) await data.setPodcastCategory(data.podcastIdFor(addressOf(title))!, category)
}

const seven = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf']
const heading = (name: string) => toggle(name).closest('h2')!.parentElement!

describe('dragging a podcast in the library', () => {
  beforeEach(stubLibraryGrid)
  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(document, 'visibilityState')
  })

  it.each([
    ['back along its line', 'Charlie', () => on(rowOf('Alpha')), ['Charlie', 'Alpha', 'Bravo', 'Delta', 'Echo', 'Foxtrot', 'Golf']],
    ['on along its line', 'Alpha', () => on(rowOf('Bravo'), 'right'), ['Bravo', 'Alpha', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf']],
    ['up to another line', 'Foxtrot', () => on(rowOf('Bravo')), ['Alpha', 'Foxtrot', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Golf']],
    ['down to another line', 'Bravo', () => on(rowOf('Echo'), 'right'), ['Alpha', 'Charlie', 'Delta', 'Echo', 'Bravo', 'Foxtrot', 'Golf']],
    ['past the last cover, to the end', 'Bravo', () => pastTheEndOf('Podcasts'), ['Alpha', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Bravo']],
  ])('moves it %s, and keeps it there', async (_, title, to, order) => {
    await launch(backendWith(seven))
    await screen.findByRole('list', { name: 'Podcasts' })

    const row = rowOf(title)
    const at = to()
    await holdAndMove(row, at)
    fireEvent.touchEnd(row, { touches: [], changedTouches: [] })

    expect(titlesIn('Podcasts')).toEqual(order)
    // Still there once the library brings the saved order.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(titlesIn('Podcasts')).toEqual(order)
  })

  it('leaves room of one cover where it would land as it goes', async () => {
    await launch(backendWith(['Alpha', 'Bravo', 'Charlie', 'Delta']))
    await screen.findByRole('list', { name: 'Podcasts' })

    const row = rowOf('Bravo')
    await holdAndMove(row)
    expect(shownIn('Podcasts')).toEqual(['Alpha', 'gap', 'Charlie', 'Delta'])
    fireEvent.touchMove(row, fingerAt(on(rowOf('Delta'), 'right')))
    expect(shownIn('Podcasts')).toEqual(['Alpha', 'Charlie', 'Delta', 'gap'])
    fireEvent.touchMove(row, fingerAt(on(rowOf('Alpha'))))
    expect(shownIn('Podcasts')).toEqual(['gap', 'Alpha', 'Charlie', 'Delta'])
    await letGo(row)
  })

  it('keeps its cover under the finger, across as well as down', async () => {
    await launch(backendWith(['Alpha', 'Bravo']))
    await screen.findByRole('list', { name: 'Podcasts' })
    const row = rowOf('Alpha')
    const held = on(row)
    const { left, top } = row.getBoundingClientRect()

    await holdAndMove(row, { x: held.x + 130, y: held.y + 40 })

    const card = document.querySelector<HTMLElement>('.dragged-podcast')!
    expect(card.style.transform).toBe(`translate3d(${left + 130}px, ${top + 40}px, 0px)`)
    await letGo(row)
  })

  it('moves it into a closed category by dropping it on the heading', async () => {
    const data = backendWith(['Alpha', 'Bravo'])
    await categorize(data, 'News', ['Bravo'])
    const { user } = await launch(data)
    await screen.findByRole('region', { name: 'News' })
    await user.click(toggle('Other'))

    await holdAndDrag(rowOf('Alpha'), on(heading('News')))

    await waitFor(() => expect(toggle('News')).toHaveAccessibleName('News, 2 podcasts'))
    expect(screen.queryByRole('region', { name: 'Other' })).not.toBeInTheDocument()
    await user.click(toggle('News'))
    expect(titlesIn('News')).toEqual(['Alpha', 'Bravo'])
  })

  it('opens a closed category it is held over, to place it among its podcasts', async () => {
    const data = backendWith(['Alpha', 'Bravo'])
    await categorize(data, 'News', ['Bravo'])
    const { user } = await launch(data)
    await screen.findByRole('region', { name: 'News' })
    await user.click(toggle('Other'))

    const row = rowOf('Alpha')
    await holdAndMove(row, on(heading('News')))
    await waitFor(() => expect(toggle('News')).toHaveAttribute('aria-expanded', 'true'))
    const at = on(rowOf('Bravo'), 'right')
    fireEvent.touchMove(row, fingerAt(at))
    await letGo(row, at)

    expect(titlesIn('News')).toEqual(['Bravo', 'Alpha'])
  })

  it('moves it into an empty category', async () => {
    const data = backendWith(['Alpha', 'Bravo'])
    data.seedCategory('News')
    const { user } = await launch(data)
    await screen.findByRole('region', { name: 'News' })
    await user.click(toggle('News'))
    await user.click(toggle('Other'))

    await holdAndDrag(rowOf('Alpha'), on(screen.getByText(/No podcasts here yet/)))

    expect(titlesIn('News')).toEqual(['Alpha'])
    expect(titlesIn('Other')).toEqual(['Bravo'])
  })

  it('moves it between the podcasts of another open category', async () => {
    const data = backendWith(['Alpha', 'Bravo', 'Charlie'])
    await categorize(data, 'News', ['Alpha', 'Charlie'])
    const { user } = await launch(data)
    await screen.findByRole('region', { name: 'News' })
    await user.click(toggle('News'))
    await user.click(toggle('Other'))

    await holdAndDrag(rowOf('Bravo'), on(rowOf('Alpha'), 'right'))

    expect(titlesIn('News')).toEqual(['Alpha', 'Bravo', 'Charlie'])
    await waitFor(() => expect(toggle('News')).toHaveAccessibleName('News, 3 podcasts'))
    expect(titlesIn('News')).toEqual(['Alpha', 'Bravo', 'Charlie'])
  })

  it('does not open the podcast it was held on when let go', async () => {
    await launch(backendWith(['Alpha', 'Bravo']))
    await screen.findByRole('list', { name: 'Podcasts' })

    const row = rowOf('Bravo')
    await holdAndMove(row, on(row))
    fireEvent.touchEnd(row, { touches: [], changedTouches: [] })
    fireEvent.click(screen.getByRole('button', { name: /Bravo/ }))

    expect(screen.getByRole('heading', { name: 'Library' })).toBeInTheDocument()
  })

  it.each([
    ['the system takes the touch away', async (row: HTMLElement) => void fireEvent.touchCancel(row, { touches: [] })],
    ['the app is hidden', async (_: HTMLElement, native: FakeNativeBridge) => setIphoneVisibility({ native }, 'hidden')],
    ['another finger lands outside the grid', async () => {
      fireEvent.touchStart(document.body, { touches: [{ clientX: 40, clientY: 165 }, { clientX: 60, clientY: 10 }] })
    }],
  ])('leaves it where it was when %s', async (_, interrupt) => {
    const { native } = await launch(backendWith(['Alpha', 'Bravo', 'Charlie', 'Delta']))
    await screen.findByRole('list', { name: 'Podcasts' })

    const row = rowOf('Delta')
    await holdAndMove(row, on(rowOf('Alpha')))
    expect(shownIn('Podcasts')).toEqual(['gap', 'Alpha', 'Bravo', 'Charlie'])
    await interrupt(row, native)

    expect(document.querySelector('.dragged-podcast')).toBeNull()
    await letGo(row)
    expect(titlesIn('Podcasts')).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta'])
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(titlesIn('Podcasts')).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta'])
  })

  it('picks nothing up when a second finger joins the press', async () => {
    await launch(backendWith(['Alpha', 'Bravo', 'Charlie']))
    await screen.findByRole('list', { name: 'Podcasts' })
    const row = rowOf('Charlie')
    const { touches } = fingerAt(on(row))

    fireEvent.touchStart(row, { touches })
    fireEvent.touchStart(row, { touches: [...touches, { clientX: 60, clientY: 10 }] })
    await hold()
    fireEvent.touchMove(row, fingerAt(on(rowOf('Alpha'))))
    await letGo(row)

    expect(titlesIn('Podcasts')).toEqual(['Alpha', 'Bravo', 'Charlie'])
  })

  it('puts it back and says so when the move can’t be saved', async () => {
    const data = backendWith(['Alpha', 'Bravo'])
    await launch(data)
    await screen.findByRole('list', { name: 'Podcasts' })
    data.goOffline()

    await holdAndDrag(rowOf('Bravo'), on(rowOf('Alpha')))

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t move the podcast')
    expect(titlesIn('Podcasts')).toEqual(['Alpha', 'Bravo'])
  })

  describe('sliding', () => {
    /** How far each cover slid, across and down, by its title. The browser is given animations that end at once, which jsdom has none of. */
    function watchSlides() {
      const slid = new Map<string, string>()
      Element.prototype.animate = function (this: Element, keyframes) {
        const title = this.querySelector('.podcast-title')?.textContent
        if (title && this.matches('li:not([aria-hidden])')) slid.set(title, String((keyframes as Keyframe[])[0].transform))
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
      // Charlie moves along the line, and Delta up from the start of the next.
      ['slide', false, [['Charlie', 'translate(100px, 0px)'], ['Delta', 'translate(-200px, 130px)']]],
      ['only jump, with less motion asked for,', true, []],
    ])('the covers passed %s out of the way, along a line and between lines', async (_, reduced, expected) => {
      stubReducedMotion(reduced)
      const slid = watchSlides()
      await launch(backendWith(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']))
      await screen.findByRole('list', { name: 'Podcasts' })
      const row = rowOf('Bravo')
      await holdAndMove(row)
      slid.clear()

      fireEvent.touchMove(row, fingerAt(on(rowOf('Delta'), 'right')))

      expect(shownIn('Podcasts')).toEqual(['Alpha', 'Charlie', 'Delta', 'gap', 'Echo'])
      expect([...slid]).toEqual(expected)
      await letGo(row)
      expect(titlesIn('Podcasts')).toEqual(['Alpha', 'Charlie', 'Delta', 'Bravo', 'Echo'])
    })
  })
})
