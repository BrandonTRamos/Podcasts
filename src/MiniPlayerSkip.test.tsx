import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Profiler } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { book, bookRow, button, connectShelf, launch } from './test/books'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { failFile, loadLength, playTo } from './test/nativePlayback'
import { first, owner, second, show } from './test/shows'
import { chooseAction, chooseSkipForward, episodeRow, miniPlayer, openExampleShow, plays } from './test/ui'

type Seeded = Omit<typeof first, 'durationSeconds'> & { durationSeconds: number | null }

/** Opens the show's page with these episodes. */
async function openShow(...episodes: Seeded[]) {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), episodes.length ? episodes : [first, second])
  const app = await launch(data)
  await openExampleShow(app.user)
  return app
}

type Opened = Awaited<ReturnType<typeof openShow>>

const play = ({ user }: Opened, title = first.title) =>
  user.click(within(episodeRow(title)).getByRole('button', { name: plays(title) }))

const mini = () => within(miniPlayer())

describe('skipping forward from the mini player', () => {
  it('skips by the chosen length from the button after Play, leaving Now Playing closed', async () => {
    const app = await openShow()
    await play(app)
    await playTo(app.native, 600, 2700)

    const buttons = mini().getAllByRole('button')
    const skip = mini().getByRole('button', { name: 'Skip forward 30 seconds' })
    expect(buttons.indexOf(skip)).toBe(buttons.indexOf(mini().getByRole('button', { name: 'Pause' })) + 1)
    await app.user.click(skip)
    expect(app.native.audio.loaded).toMatchObject({ position: 630, status: 'playing' })
    expect(screen.queryByRole('button', { name: 'Close now playing' })).toBeNull()

    await app.user.click(mini().getByRole('button', { name: new RegExp(first.title) }))
    await chooseSkipForward(app.user, 45)
    await app.user.click(screen.getByRole('button', { name: 'Close now playing' }))
    await app.user.click(mini().getByRole('button', { name: 'Pause' }))
    await app.user.click(mini().getByRole('button', { name: 'Skip forward 45 seconds' }))
    expect(app.native.audio.loaded).toMatchObject({ position: 675, status: 'paused' })
  })

  it('is left out when playback has failed', async () => {
    const app = await openShow()
    await play(app)
    expect(mini().getByRole('button', { name: /^Skip forward/ })).toBeInTheDocument()
    await failFile(app.native)
    expect(mini().getByRole('alert')).toBeInTheDocument()
    expect(mini().queryByRole('button', { name: /^Skip forward/ })).toBeNull()

    await chooseAction(app.user, episodeRow(second.title), 'Play from here')
    expect(await mini().findByRole('button', { name: /^Skip forward/ })).toBeInTheDocument()
    await failFile(app.native)
    expect(mini().getByRole('button', { name: 'View error' })).toBeInTheDocument()
    expect(mini().queryByRole('button', { name: /^Skip forward/ })).toBeNull()
  })
})

describe('the mini player’s second line', () => {
  /** What the mini player says of what is loaded, after its title. */
  const line = (title = first.title) => {
    const said = mini().getByRole('button', { name: new RegExp(title) }).textContent
    return said.slice(said.lastIndexOf(title) + title.length)
  }

  it('shows the show and the time left, which follows playback', async () => {
    const app = await openShow()
    await play(app)
    expect(line()).toBe('The Example Show · 45 min left')

    await playTo(app.native, 900, 2700)
    expect(line()).toBe('The Example Show · 30 min left')
    await playTo(app.native, 2670)
    expect(line()).toBe('The Example Show · 30 sec left')

    await play(app, second.title)
    expect(line(second.title)).toBe('The Example Show · 1 hr 2 min left')
  })

  it('adds nothing while the length isn’t known', async () => {
    const app = await openShow({ ...first, durationSeconds: null }, { ...second, durationSeconds: null })
    await chooseAction(app.user, episodeRow(second.title), 'Play from here')
    await mini().findByText('Playing in order')
    expect(line(second.title)).toBe('The Example Show · Playing in order')

    await play(app)
    await playTo(app.native, 60)
    expect(line()).toBe('The Example Show')

    await loadLength(app.native, 660)
    expect(line()).toBe('The Example Show · 10 min left')
  })

  it('keeps Playing in order and Caught up after the show, before the time left', async () => {
    const app = await openShow()
    await chooseAction(app.user, episodeRow(second.title), 'Play from here')
    await mini().findByText('Playing in order')
    await playTo(app.native, 600, 3723)
    expect(line(second.title)).toBe('The Example Show · Playing in order · 52 min left')

    await act(async () => app.native.audio.playToEnd())
    expect(line(second.title)).toBe('The Example Show · Caught up · 0 sec left')
  })

  it('keeps an audiobook’s chapter and author before the time left in the book', async () => {
    const app = await launch()
    await connectShelf(app, [book])
    await app.user.click(within(bookRow(book.title)).getByRole('button', { name: plays(book.title) }))
    await playTo(app.native, 60, 3660)
    expect(line('Windward')).toBe('Alex Lake · 1 hr left')

    await act(async () => app.native.audio.readChapters([{ start: 0, title: 'Departure' }, { start: 600, title: 'Across the bay' }]))
    expect(line('Windward')).toBe('Departure · Alex Lake · 1 hr left')
    await playTo(app.native, 1260)
    expect(line('Windward')).toBe('Across the bay · Alex Lake · 40 min left')
  })

  it('adds nothing for an audiobook of unknown length', async () => {
    const app = await launch()
    await connectShelf(app, [{ ...book, duration: 0 }])
    await app.user.click(within(bookRow(book.title)).getByRole('button', { name: /^Windward/ }))
    await app.user.click(await button('Play'))
    await app.user.click(await button('Close now playing'))
    expect(line('Windward')).toBe('Alex Lake')
  })
  it('updates the time left without redrawing the rest of the app', async () => {
    const data = fakeDataApi()
    data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first])
    const auth = fakeAuth(owner)
    await auth.signIn(owner.email, owner.password)
    const native = new FakeNativeBridge()
    const committed = vi.fn()
    render(
      <Profiler id="app" onRender={committed}>
        <App services={fakeIphoneServices({ auth, data, native })} />
      </Profiler>,
    )
    const user = userEvent.setup()
    await openExampleShow(user)
    await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
    await playTo(native, 2600, 2700)
    expect(line()).toBe('The Example Show · 2 min left')
    expect(committed).toHaveBeenCalled()
    committed.mockClear()

    await playTo(native, 2650)
    expect(line()).toBe('The Example Show · 50 sec left')
    await playTo(native, 2651)
    expect(line()).toBe('The Example Show · 49 sec left')
    expect(committed).not.toHaveBeenCalled()
  })
})
