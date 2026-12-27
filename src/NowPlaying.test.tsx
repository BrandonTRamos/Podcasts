import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { book, connectShelf, launch } from './test/books'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { playback, playTo } from './test/nativePlayback'
import { episode, owner, rome, show } from './test/shows'
import { episodeRow, miniPlayer, openExampleShow, openLibrary, openPreview, plays } from './test/ui'

const showNotes = '<ul><li>00:00 Intro</li><li>05:30 Why RSS still wins</li><li>12:00 Local AI</li></ul>'

/** Every button on now playing, in the order it is read out. */
const buttons = () => within(screen.getByRole('main')).getAllByRole('button')
const foot = (count: number) => buttons().slice(-count)

/** The page owns Close. iOS supplies the other button, including its accessibility label. */
function expectOutputBesideClose() {
  const nav = within(screen.getByRole('main')).getByRole('navigation')
  expect(within(nav).getByRole('button')).toHaveAccessibleName('Close now playing')
  expect(nav.querySelector('.audio-output')).toHaveAttribute('aria-hidden', 'true')
}

async function signedIn(data = fakeDataApi()) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native })} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  return { native, user: userEvent.setup() }
}

async function openNowPlaying(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(within(episodeRow(title)).getByRole('button', { name: plays(title) }))
  await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(title) }))
}

async function playEpisode(notes: string | null = showNotes) {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [{ ...episode, durationSeconds: 3600, showNotes: notes }])
  const app = await signedIn(data)
  await openExampleShow(app.user)
  await openNowPlaying(app.user, episode.title)
  await playTo(app.native, 0, 3600)
  return app
}

async function openBook() {
  const app = await launch()
  await openLibrary(app.user)
  await connectShelf(app, [book])
  await app.user.click(await screen.findByRole('button', { name: /^Windward/ }))
  return app
}

describe('the foot of now playing', () => {
  it('has speed, show notes and the queue for an episode', async () => {
    const { user } = await playEpisode()

    expectOutputBesideClose()
    const [speed, notes, queue] = foot(3)
    expect(speed).toHaveAccessibleName('Speed 1.00×. Change speed')
    expect(within(speed).getByText('Speed')).toBeVisible()
    expect(within(speed).getByText('1.00×')).toBeVisible()
    expect(queue).toHaveTextContent('Queue')
    expect(notes).toHaveTextContent('Show notes')

    await user.click(notes)
    expect(await screen.findByRole('region', { name: 'Show notes' })).toBeInTheDocument()
  })

  it('has speed and the book’s details for an audiobook', async () => {
    const { user } = await openBook()

    expectOutputBesideClose()
    const [speed, details] = foot(2)
    expect(within(speed).getByText('Speed')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Queue' })).not.toBeInTheDocument()

    await user.click(details)
    expect(screen.getByRole('dialog', { name: 'Windward' })).toBeInTheDocument()
  })

  it('has speed, show notes and the queue for a preview', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: rome.title, author: rome.author, artworkUrl: rome.artworkUrl, description: null,
      episodes: [{ ...episode, showNotes }],
    })
    const { user } = await signedIn(data)
    await openPreview(user, rome.title)
    await openNowPlaying(user, episode.title)

    expectOutputBesideClose()
    const [speed, notes, queue] = foot(3)
    expect(within(speed).getByText('Speed')).toBeVisible()
    expect(notes).toHaveTextContent('Show notes')
    await user.click(queue)
    expect(await screen.findByRole('heading', { name: 'Queue' })).toBeInTheDocument()
  })

  it('opens the speed above the row, which stays last', async () => {
    const { user } = await playEpisode()

    await user.click(foot(3)[0])
    const slider = screen.getByRole('slider', { name: 'Playback speed' })
    const [speed] = foot(3)
    expect(speed).toHaveAccessibleName('Speed 1.00×. Hide speed')
    expect(slider.compareDocumentPosition(speed)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

describe('the chapters on now playing’s seek bar', () => {
  it('are sought across on one slider, which keeps the title, place and times in step', async () => {
    const { native } = await playEpisode()
    const seek = screen.getByRole('slider', { name: 'Seek' })
    expect(screen.getAllByRole('slider')).toHaveLength(1)
    expect(seek).toHaveAttribute('max', '3600')
    expect(screen.getByText('Intro')).toBeVisible()
    expect(screen.getByText('1 of 3')).toBeVisible()

    fireEvent.change(seek, { target: { value: '900' } })
    expect(playback(native).position).toBe(900)
    expect(screen.getByText('Local AI')).toBeVisible()
    expect(screen.getByText('3 of 3')).toBeVisible()
    expect(seek).toHaveAttribute('aria-valuetext', '15:00 of 1:00:00')

    fireEvent.change(seek, { target: { value: '400' } })
    expect(playback(native).position).toBe(400)
    expect(screen.getByRole('button', { name: 'Chapter 2 of 3: Why RSS still wins. Show all chapters' })).toBeVisible()
    expect(screen.getByText('2 of 3')).toBeVisible()
    // The time heard, and the whole episode's length.
    expect(screen.getByText('6:40')).toBeVisible()
    expect(screen.getByText('1:00:00')).toBeVisible()
  })

  it('leave no line of their own when there are none', async () => {
    await playEpisode(null)

    expect(screen.getByRole('slider', { name: 'Seek' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /Show all chapters|chapter$/ })).not.toBeInTheDocument()
  })
})
