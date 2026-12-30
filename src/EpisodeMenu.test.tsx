import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { LONG_PRESS_MS } from './longPress'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { playback, playTo } from './test/nativePlayback'
import { episodeRow, miniPlayer, openActions, openExampleShow, openLibrary, openPreview, openShowNotes, plays } from './test/ui'
import { owner, rome, show } from './test/shows'

// An episode's menu: by touching and holding its row, by the row's own button, and on the episode's page.

const started = { title: 'Half Heard', publishedAt: '2026-11-03T08:00:00.000Z', durationSeconds: 3600, showNotes: 'Notes on it.' }
const queued = { title: 'Already Queued', publishedAt: '2026-11-02T08:00:00.000Z', durationSeconds: 1800 }
const menuName = `More actions for ${started.title}`

afterEach(() => {
  vi.useRealTimers()
})

async function launch({ eligible = false } = {}) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [startedId, queuedId] = data.ingest(podcastId, [started, queued])
  data.seedEpisodeState({ podcastId, episodeId: startedId, positionSeconds: 1200, played: false })
  data.seedEpisodeState({ podcastId, episodeId: queuedId, positionSeconds: 0, played: false, queueOrder: 1 })
  data.listInDirectory(rome)
  data.publishPreview(rome.feedUrl, { ...rome, episodes: [{ ...started, enclosureUrl: 'https://media.example.com/preview.mp3' }] })
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(
    <App
      services={fakeIphoneServices({
        auth: eligible ? { ...auth, refreshPreparedAccess: async () => true } : auth,
        data,
        native,
        device,
      })}
    />,
  )
  const user = userEvent.setup()
  await screen.findByRole('list', { name: 'Latest episodes' })
  return { data, native, user, device, startedId, queuedId }
}

type User = Awaited<ReturnType<typeof launch>>['user']

const latest = {
  name: 'Latest',
  open: async () => {},
  row: () => within(screen.getByRole('list', { name: 'Latest episodes' })).getByRole('heading', { name: started.title }).closest('li')!,
}
const inProgress = {
  name: 'In Progress',
  open: async (user: User) => {
    await openLibrary(user)
    await user.click(screen.getByRole('tab', { name: 'In Progress' }))
    await screen.findByRole('list', { name: 'In progress' })
  },
  row: () => within(screen.getByRole('list', { name: 'In progress' })).getByRole('listitem'),
}
const page = { name: 'a podcast’s page', open: openExampleShow, row: () => episodeRow(started.title) }

const menu = () => screen.queryByRole('group', { name: menuName })
const actionsIn = (group: HTMLElement) => within(group).getAllByRole('button').map((button) => button.textContent)
const notesShown = () => screen.queryByRole('heading', { level: 1, name: started.title })

const at = (clientX: number, clientY: number) => ({ button: 0, clientX, clientY })
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

/** Presses `target` without letting go. Real time stands still until the test ends, or `letGo`. */
function press(target: Element) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fireEvent.pointerDown(target, at(100, 100))
}

/** Lifts the finger. The click a touch sends follows. */
function letGo(target: Element) {
  fireEvent.pointerUp(target, at(100, 100))
  vi.useRealTimers()
  fireEvent.click(target)
}

describe.each([latest, inProgress, page])('touching and holding a row in $name', ({ open, row }) => {
  it.each([
    ['its title', () => within(row()).getByRole('button', { name: started.title })],
    ['the rest of it', () => row()],
  ])('opens its menu from %s, and letting go does nothing else', async (_, part) => {
    const { user, native } = await launch()
    await open(user)

    press(part())
    wait(LONG_PRESS_MS - 1)
    expect(menu()).not.toBeInTheDocument()
    wait(1)
    expect(menu()).toBeInTheDocument()
    letGo(part())

    expect(actionsIn(menu()!)).toEqual([
      'Play from here', 'View show notes', 'Mark played', 'Play next', 'Add to queue', 'Download',
    ])
    expect(notesShown()).not.toBeInTheDocument()
    expect(playback(native).loads).toBe(0)
  })
})

describe('touching and holding a row', () => {
  it('keeps the menu open without navigating when a held cover is released', async () => {
    await launch()
    const cover = within(latest.row()).getByRole('button', { name: `Open podcast ${show.title}` })
    press(cover)
    wait(LONG_PRESS_MS)
    expect(menu()).toBeInTheDocument()
    letGo(cover)
    expect(menu()).toBeInTheDocument()
    expect(latest.row()).toBeInTheDocument()
  })

  it('leaves an action chosen straight after letting go to work', async () => {
    const { data, startedId } = await launch()
    press(latest.row())
    wait(LONG_PRESS_MS)
    // This release sends no click of its own.
    fireEvent.pointerUp(latest.row(), at(100, 100))

    const action = within(menu()!).getByRole('button', { name: 'Mark played' })
    fireEvent.pointerDown(action, at(100, 200))
    fireEvent.pointerUp(action, at(100, 200))
    fireEvent.click(action)
    vi.useRealTimers()

    await waitFor(() => expect(data.savedState(startedId)).toMatchObject({ played: true }))
  })

  it('does nothing else on letting go when the browser called the hold first', async () => {
    const { native } = await launch()
    press(latest.row())
    wait(LONG_PRESS_MS / 2)
    fireEvent.contextMenu(latest.row(), at(100, 100))
    expect(menu()).toBeInTheDocument()
    letGo(within(latest.row()).getByRole('button', { name: started.title }))

    expect(menu()).toBeInTheDocument()
    expect(notesShown()).not.toBeInTheDocument()
    expect(playback(native).loads).toBe(0)
  })

  it('opens from the menu key after a hold the browser cut short', async () => {
    const { user } = await launch()
    press(latest.row())
    wait(LONG_PRESS_MS)
    fireEvent.pointerCancel(latest.row())
    vi.useRealTimers()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(menu()).not.toBeInTheDocument())

    fireEvent.contextMenu(latest.row())
    expect(menu()).toBeInTheDocument()
  })

  it('opens no menu once the press has moved, or become a scroll', async () => {
    await launch()

    press(latest.row())
    wait(LONG_PRESS_MS / 2)
    fireEvent.pointerMove(latest.row(), at(100, 112))
    wait(LONG_PRESS_MS)
    expect(menu()).not.toBeInTheDocument()

    fireEvent.pointerDown(latest.row(), at(100, 100))
    fireEvent.pointerCancel(latest.row())
    wait(LONG_PRESS_MS)
    expect(menu()).not.toBeInTheDocument()
  })

  it('allows for a finger that isn’t quite still', async () => {
    await launch()

    press(latest.row())
    fireEvent.pointerMove(latest.row(), at(103, 104))
    wait(LONG_PRESS_MS)

    expect(menu()).toBeInTheDocument()
  })

  it('opens show notes on a short press', async () => {
    await launch()

    press(latest.row())
    wait(LONG_PRESS_MS / 2)
    letGo(latest.row())

    expect(await screen.findByRole('heading', { level: 1, name: started.title })).toBeInTheDocument()
    expect(menu()).not.toBeInTheDocument()
  })

  it.each([
    ['Latest', 'its ring', latest, () => within(latest.row()).getByRole('button', { name: plays(started.title) })],
    ['a podcast’s page', 'its plus', page, () => within(page.row()).getByRole('button', { name: `Add ${started.title}` })],
  ])('opens no menu in %s from %s', async (_, _control, { open }, control) => {
    const { user } = await launch()
    await open(user)

    press(control())
    wait(LONG_PRESS_MS)

    expect(menu()).not.toBeInTheDocument()
  })

  it('opens none in a podcast’s preview', async () => {
    const { user } = await launch()
    await openPreview(user, rome.title)

    press(episodeRow(started.title))
    wait(LONG_PRESS_MS)

    expect(screen.queryByRole('group', { name: /^More actions/ })).not.toBeInTheDocument()
    expect(within(episodeRow(started.title)).queryByRole('button', { name: /^More actions/ })).not.toBeInTheDocument()
  })
})

describe('a row’s menu button', () => {
  it('works from the keyboard, and has the focus again once the menu closes', async () => {
    const { user, data, startedId } = await launch()
    const button = within(latest.row()).getByRole('button', { name: menuName })

    act(() => button.focus())
    await user.keyboard('{Enter}')
    expect(menu()).toBeInTheDocument()
    await user.tab()
    expect(within(menu()!).getByRole('button', { name: 'Play from here' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()

    await user.keyboard('{Enter}')
    await user.tab()
    await user.tab()
    await user.tab()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(data.savedState(startedId)).toMatchObject({ played: true }))
    expect(button).toHaveFocus()
  })
})

describe('the menu on an episode’s page', () => {
  /** Opens the episode's page from Latest, then its menu. */
  async function openPageMenu(options?: Parameters<typeof launch>[0]) {
    const app = await launch(options)
    await openShowNotes(app.user, latest.row())
    await screen.findByRole('heading', { level: 1, name: started.title })
    const main = screen.getByRole('main')
    await openActions(app.user, main)
    const choose = (name: string) => app.user.click(within(menu()!).getByRole('button', { name }))
    return { ...app, main, choose }
  }

  it('has a row’s actions but View show notes', async () => {
    await openPageMenu()

    expect(actionsIn(menu()!)).toEqual(['Play from here', 'Mark played', 'Play next', 'Add to queue', 'Download'])
  })

  it('plays from here', async () => {
    const { native, choose } = await openPageMenu()

    await choose('Play from here')

    await waitFor(() => expect(playback(native)).toMatchObject({ playing: true, position: 0 }))
    await playTo(native, 5, 3600)
    await userEvent.click(within(miniPlayer()).getByText(started.title))
    expect(screen.getByText('Playing in order')).toBeInTheDocument()
  })

  it('plays the original where that is offered', async () => {
    const { native, choose } = await openPageMenu({ eligible: true })
    await waitFor(() => expect(actionsIn(menu()!).slice(0, 2)).toEqual(['Play from here', 'Play Original']))

    await choose('Play Original')

    expect(playback(native)).toMatchObject({ playing: true, position: 0 })
  })

  it('marks it played, then unplayed', async () => {
    const { user, data, startedId, main, choose } = await openPageMenu()

    await choose('Mark played')
    await waitFor(() => expect(data.savedState(startedId)).toMatchObject({ played: true }))
    await openActions(user, main)
    await choose('Mark unplayed')

    await waitFor(() => expect(data.savedState(startedId)).toMatchObject({ played: false, positionSeconds: 0 }))
  })

  it.each([
    ['Play next', [started.title, queued.title]],
    ['Add to queue', [queued.title, started.title]],
  ])('queues it with %s', async (action, order) => {
    const { user, choose } = await openPageMenu()

    await choose(action)

    await user.click(screen.getByRole('button', { name: 'Queue' }))
    const queue = await screen.findByRole('list', { name: 'Queued episodes' })
    expect(within(queue).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(order)
  })

  it('downloads it, and then no longer offers to', async () => {
    const { user, native, main, choose } = await openPageMenu()

    await choose('Download')
    await act(async () => native.downloads.finish(started.title))

    expect(await within(main).findByText('Downloaded')).toBeInTheDocument()
    await openActions(user, main)
    expect(actionsIn(menu()!)).not.toContain('Download')
  })

  it('doesn’t offer to play what can’t be, offline', async () => {
    const { device } = await openPageMenu()

    act(() => device.goOffline())

    expect(actionsIn(menu()!)).toEqual(['Mark played', 'Play next', 'Add to queue', 'Download'])
  })

  it('isn’t there for a preview’s episode', async () => {
    const { user } = await launch()
    await openPreview(user, rome.title)
    await user.click(within(episodeRow(started.title)).getByRole('button', { name: started.title }))
    await screen.findByRole('heading', { level: 1, name: started.title })

    expect(screen.queryByRole('button', { name: /^More actions/ })).not.toBeInTheDocument()
  })
})
