import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import type { Chapter } from './services'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { loadLength, playback } from './test/nativePlayback'
import { withSessionMemory } from './sessionMemory'
import { chooseLibraryAction, openLibrary } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', author: 'Example Media' }
const episode = {
  title: 'Episode 12: Open Podcasts',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 3600,
  enclosureUrl: 'https://media.example.com/show/ep12.mp3',
}

const published: Chapter[] = [
  { start: 0, title: 'Cold open' },
  { start: 90, title: 'The news' },
  { start: 1500, title: 'Interview' },
]

/**
 * Signs in to a library holding one episode with these show notes and
 * published chapters, plays it, and opens now playing (having gone offline
 * first, if told to), where the file's length arrives.
 */
async function play({
  data = fakeDataApi(),
  showNotes = null,
  publishedChapters = [],
  offline = false,
  device = new FakeDevice(),
}: {
  data?: FakeDataApi
  device?: FakeDevice
  showNotes?: string | null
  publishedChapters?: Chapter[]
  offline?: boolean
}) {
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [episodeId] = data.ingest(podcastId, [{ ...episode, showNotes, publishedChapters }])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
  await user.click(await screen.findByRole('button', { name: episode.title }))
  const miniPlayer = screen.getByRole('region', { name: 'Mini player' })
  if (offline) data.goOffline()
  await user.click(within(miniPlayer).getByRole('button', { name: new RegExp(episode.title) }))
  await loadLength(native, 3600)
  return { native, data, episodeId, user }
}

/** The seek bar's chapter marks: each one's place along it, as a fraction of the file. */
function marks() {
  const style = screen.getByRole('slider', { name: 'Seek' }).style.getPropertyValue('--chapter-marks')
  return [...new Set([...style.matchAll(/\* ([\d.]+)\)/g)].map((match) => Number(match[1])))]
}

describe('published chapters in now playing', () => {
  it('show in the chapter’s title, the steps and the seek bar’s marks', async () => {
    const { native, user } = await play({ publishedChapters: published })

    expect(await screen.findByRole('button', { name: 'Chapter 1 of 3: Cold open. Show all chapters' })).toBeInTheDocument()
    expect(marks()).toEqual([90 / 3600, 1500 / 3600])

    await user.click(screen.getByRole('button', { name: 'Next chapter' }))
    expect(playback(native).position).toBe(90)
    expect(screen.getByRole('button', { name: 'Chapter 2 of 3: The news. Show all chapters' })).toBeInTheDocument()
  })
})

describe('which chapters are used', () => {
  const notes = '<ul><li>00:00 Notes intro</li><li>10:00 Notes middle</li><li>20:00 Notes end</li></ul>'
  const showingNotes = () => screen.findByRole('button', { name: 'Chapter 1 of 3: Notes intro. Show all chapters' })
  const showingPublished = () => screen.findByRole('button', { name: 'Chapter 1 of 3: Cold open. Show all chapters' })

  it('published chapters before show-notes chapters', async () => {
    await play({ showNotes: notes, publishedChapters: published })

    expect(await showingPublished()).toBeInTheDocument()
    expect(marks()).toEqual([90 / 3600, 1500 / 3600])
  })

  it('show-notes chapters until published chapters arrive, which then take over', async () => {
    const data = fakeDataApi()
    data.holdPublishedChapters()
    await play({ data, showNotes: notes, publishedChapters: published })

    expect(await showingNotes()).toBeInTheDocument()
    act(() => data.releasePublishedChapters())

    expect(await showingPublished()).toBeInTheDocument()
    expect(marks()).toEqual([90 / 3600, 1500 / 3600])
  })

  it('published chapters at once, without waiting for the show notes, and still once they arrive', async () => {
    const data = fakeDataApi()
    data.holdShowNotes()
    await play({ data, showNotes: notes, publishedChapters: published })

    expect(await showingPublished()).toBeInTheDocument()
    await act(async () => data.releaseShowNotes())

    expect(screen.getByRole('button', { name: 'Chapter 1 of 3: Cold open. Show all chapters' })).toBeInTheDocument()
  })

  it('show-notes chapters when the published chapters can’t be had', async () => {
    const data = fakeDataApi()
    data.failPublishedChapters()
    const { episodeId } = await play({ data, showNotes: notes, publishedChapters: published })

    expect(await showingNotes()).toBeInTheDocument()
    expect(data.publishedChaptersAskedFor(episodeId)).toBe(1)
  })

  it('show-notes chapters when fewer than two published chapters start inside the file', async () => {
    await play({
      showNotes: notes,
      publishedChapters: [
        { start: 0, title: 'Cold open' },
        { start: 3600, title: 'At the very end' },
        { start: 4000, title: 'Past the end' },
      ],
    })

    expect(await showingNotes()).toBeInTheDocument()
  })

  it('published chapters without those that start past the file’s end', async () => {
    await play({ showNotes: notes, publishedChapters: [...published, { start: 3600, title: 'At the very end' }] })

    expect(await showingPublished()).toBeInTheDocument()
    expect(marks()).toEqual([90 / 3600, 1500 / 3600])
  })

  it('none offline, as today, where neither can be had', async () => {
    await play({ showNotes: notes, publishedChapters: published, offline: true })
    await screen.findByRole('slider', { name: 'Seek' })
    await act(async () => {})

    expect(screen.queryByRole('button', { name: 'Next chapter' })).not.toBeInTheDocument()
  })
})

describe('published chapters are asked for once a session', () => {
  /** Closes now playing and opens it again from the mini player. */
  async function reopenNowPlaying(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Close now playing' }))
    const miniPlayer = screen.getByRole('region', { name: 'Mini player' })
    await user.click(within(miniPlayer).getByRole('button', { name: new RegExp(episode.title) }))
  }

  it('remembering what was found, in memory only', async () => {
    const device = new FakeDevice()
    const { data, episodeId, user } = await play({ device, publishedChapters: published })
    await screen.findByRole('button', { name: /^Chapter 1 of 3: Cold open/ })
    const stored = device.storage.keys()

    await reopenNowPlaying(user)

    expect(await screen.findByRole('button', { name: /^Chapter 1 of 3: Cold open/ })).toBeInTheDocument()
    expect(data.publishedChaptersAskedFor(episodeId)).toBe(1)
    expect(device.storage.keys()).toEqual(stored)
    expect(stored.join(' ')).not.toMatch(/chapter/i)
  })

  it('remembering that there were none', async () => {
    const { data, episodeId, user } = await play({ publishedChapters: [] })
    await screen.findByRole('slider', { name: 'Seek' })

    await reopenNowPlaying(user)
    await screen.findByRole('slider', { name: 'Seek' })

    expect(data.publishedChaptersAskedFor(episodeId)).toBe(1)
  })

  it('asking again after a failure', async () => {
    const data = fakeDataApi()
    data.failPublishedChapters()
    const { episodeId, user } = await play({ data, publishedChapters: published })
    await waitFor(() => expect(data.publishedChaptersAskedFor(episodeId)).toBe(1))
    data.repairPublishedChapters()

    await reopenNowPlaying(user)

    expect(await screen.findByRole('button', { name: /^Chapter 1 of 3: Cold open/ })).toBeInTheDocument()
    expect(data.publishedChaptersAskedFor(episodeId)).toBe(2)
  })

  it('and again after signing out and in', async () => {
    const { data, episodeId, user } = await play({ publishedChapters: published })
    await screen.findByRole('button', { name: /^Chapter 1 of 3: Cold open/ })

    await user.click(screen.getByRole('button', { name: 'Close now playing' }))
    await openLibrary(user)
    await chooseLibraryAction(user, 'Sign out')
    await user.type(await screen.findByLabelText('Email'), owner.email)
    await user.type(screen.getByLabelText('Password'), owner.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
    await user.click(await screen.findByRole('button', { name: episode.title }))
    await user.click(within(screen.getByRole('region', { name: 'Mini player' })).getByRole('button', { name: new RegExp(episode.title) }))

    expect(await screen.findByRole('button', { name: /^Chapter 1 of 3: Cold open/ })).toBeInTheDocument()
    expect(data.publishedChaptersAskedFor(episodeId)).toBe(2)
  })
})

describe('the published chapters remembered', () => {
  it('are those of the last 50 episodes asked about', async () => {
    const backend = fakeDataApi()
    const podcastId = backend.seedPodcast('https://feeds.example.com/show.xml', show)
    const ids = backend.ingest(
      podcastId,
      Array.from({ length: 52 }, (_, i) => ({ ...episode, title: `Episode ${i}`, publishedChapters: published })),
    )
    const data = withSessionMemory(backend)
    const askAbout = async (...indexes: number[]) => {
      for (const i of indexes) await data.getPublishedChapters(ids[i])
    }

    // 0 to 49, then 0 again, making 1 the one asked about longest ago; then 50 makes 51 asked about.
    await askAbout(...ids.slice(0, 50).keys(), 0, 50)
    await askAbout(0, 2, 49, 50)
    expect([0, 2, 49, 50].map((i) => backend.publishedChaptersAskedFor(ids[i]))).toEqual([1, 1, 1, 1])
    await askAbout(1)
    expect(backend.publishedChaptersAskedFor(ids[1])).toBe(2)
  })
})
