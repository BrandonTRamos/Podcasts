import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download, playback } from './test/nativePlayback'
import { chooseAction, openLibrary, openShowNotes } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}
const second = {
  title: 'Episode 2: The Sequel',
  publishedAt: '2026-11-10T08:00:00.000Z',
  durationSeconds: 3723,
  enclosureUrl: 'https://media.example.com/show/ep2.mp3',
}

/** Stand-in audio: a file of this many bytes, each different from its neighbours. */
function audioFile(length: number) {
  return Uint8Array.from({ length }, (_, i) => i % 251)
}

const firstFile = audioFile(1000)

/** The same backend, with the owner signed in to the app on an iPhone at the show's page. Native code downloads. */
async function setUpIphone() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  data.ingest(podcastId, [first, second])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(within(await screen.findByRole('list', { name: 'Podcasts' })).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
  return { data, native, user }
}

/** The episode's entry in the list on screen. */
function row(title: string) {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByRole('heading', { name: title }))
  if (!item) throw new Error(`No episode "${title}" in the list`)
  return item
}

function tap(user: ReturnType<typeof userEvent.setup>, title: string) {
  return user.click(within(row(title)).getByRole('button', { name: title }))
}

async function startDownload(user: ReturnType<typeof userEvent.setup>, title: string) {
  await chooseAction(user, row(title), 'Download')
}

/** Waits for the episode to show as downloaded. */
async function downloaded(title: string) {
  return within(row(title)).findByText('Downloaded', {}, { timeout: 3000 })
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

describe('downloading an episode', () => {
  it('shows the badge in the latest episodes too', async () => {
    const app = await setUpIphone()
    const { user } = app
    await download(app, first.title, row(first.title))
    await downloaded(first.title)

    await user.click(screen.getByRole('button', { name: 'Back to library' }))
    await user.click(screen.getByRole('button', { name: 'Latest' }))
    await screen.findByRole('list', { name: 'Latest episodes' })

    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    expect(within(row(second.title)).queryByText('Downloaded')).not.toBeInTheDocument()
  })

  it('shows the badge in the queue too', async () => {
    const app = await setUpIphone()
    const { user } = app
    await download(app, first.title, row(first.title))
    await downloaded(first.title)
    await chooseAction(user, row(first.title), 'Add to queue')
    await chooseAction(user, row(second.title), 'Add to queue')

    await user.click(screen.getByRole('button', { name: 'Back to library' }))
    await user.click(screen.getByRole('button', { name: 'Queue' }))
    await screen.findByRole('list', { name: 'Queued episodes' })

    expect(within(row(first.title)).getByText('Downloaded')).toBeInTheDocument()
    expect(within(row(second.title)).queryByText('Downloaded')).not.toBeInTheDocument()
  })

  it('downloads from the episode’s own screen', async () => {
    const { native, user } = await setUpIphone()
    await openShowNotes(user, row(first.title))
    await screen.findByRole('heading', { level: 1, name: first.title })

    await user.click(screen.getByRole('button', { name: 'Download' }))
    // What the web app fetched and stored itself, iOS is asked for, and stores.
    expect(native.downloads.started).toMatchObject([{ title: first.title, address: first.enclosureUrl }])
    act(() => native.downloads.finish(first.title, firstFile.length))

    expect(await screen.findByText('Downloaded')).toBeInTheDocument()
  })
})

describe('playing a downloaded episode', () => {
  it('streams an episode whose download is unfinished', async () => {
    const { native, user } = await setUpIphone()
    await startDownload(user, first.title)
    act(() => native.downloads.arrive(first.title, 400, 1000))
    await within(row(first.title)).findByText('40%')

    await tap(user, first.title)

    expect(playback(native).address).toBe(first.enclosureUrl)
  })
})
