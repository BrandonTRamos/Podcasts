import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import { type Chapter, previewEpisodeId, previewPodcastId } from './services'
import {
  fakeAuth,
  type FakeDataApi,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeNativeBridge,
} from './test/fakes'
import { chooseAction, openLibrary, setIphoneVisibility } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

const rome = {
  title: 'The History of Rome',
  author: 'Mike Duncan',
  artworkUrl: 'https://cdn.example.com/rome/artwork.jpg',
  feedUrl: 'https://feeds.example.com/history-of-rome.xml',
}

const ep1 = {
  title: 'Episode 1: In the Beginning',
  publishedAt: '2026-10-01T08:00:00.000Z',
  durationSeconds: 1800,
  enclosureUrl: 'https://media.example.com/rome/ep1.m4a',
  showNotes:
    '<p>Notes for episode 1.</p><ul><li>00:00 Notes intro</li><li>05:00 Notes middle</li><li>15:00 Notes end</li></ul>',
}

const embedded: Chapter[] = [
  { start: 0, title: 'Embedded intro' },
  { start: 240, title: 'Embedded middle' },
  { start: 1200, title: 'Embedded end' },
]

type User = ReturnType<typeof userEvent.setup>

async function launchIphone(
  data: FakeDataApi,
  native = new FakeNativeBridge(),
  device = new FakeDevice(),
) {
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const services = fakeIphoneServices({ auth, data, native, device })
  const { unmount } = render(<App services={services} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  return { data, native, audio: native.audio, device, user: userEvent.setup(), unmount }
}

async function openPreview(user: User, title = rome.title) {
  if (!screen.queryByRole('heading', { name: 'Search' })) {
    await user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Search' }))
    await screen.findByRole('heading', { name: 'Search' })
  }
  await screen.findByRole('list', { name: 'Top shows' })
  const card = screen
    .getAllByRole('listitem')
    .find((li) => within(li).queryByRole('heading', { name: title }) !== null)
  if (!card) throw new Error(`No search result titled ${title}`)
  await user.click(card)
  await screen.findByRole('list', { name: 'Episodes' })
}

function miniPlayer() {
  return screen.getByRole('region', { name: 'Mini player' })
}

function episodeRow(title: string) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  const item = within(list)
    .getAllByRole('listitem')
    .find((li) => within(li).queryByRole('heading', { name: title }) !== null)
  if (!item) throw new Error(`No episode row titled ${title}`)
  return item
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('iPhone ephemeral preview playback', () => {
  it('plays a preview episode over native audio, supports show-notes and embedded chapters without backend chapter/notes fetches, and writes no state', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [previewEp1] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1],
    })
    const { audio, device, user } = await launchIphone(data)
    await openPreview(user)

    await user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await waitFor(() => expect(audio.loaded?.episode.id).toBe(previewEp1.id))
    expect(audio.loaded?.episode.enclosureUrl).toBe(ep1.enclosureUrl)
    expect(audio.loaded?.episode.podcastId).toBe(previewEp1.podcastId)

    act(() => audio.playTo(30, 1800))
    expect(miniPlayer()).toHaveTextContent(ep1.title)
    expect(miniPlayer()).toHaveTextContent(rome.title)

    // Open Now Playing: show-notes chapters appear first, then embedded chapters take over once native audio reads them.
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(ep1.title) }))
    expect(await screen.findByRole('button', { name: 'Chapter 1 of 3: Notes intro. Show all chapters' })).toBeInTheDocument()

    act(() => audio.readChapters(embedded))
    expect(await screen.findByRole('button', { name: 'Chapter 1 of 3: Embedded intro. Show all chapters' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next chapter' }))
    expect(audio.loaded?.position).toBe(240)

    // Zero backend chapter, show-notes, episode-state, or listening-state calls, and nothing persisted.
    expect(data.publishedChaptersAskedFor(previewEp1.id)).toBe(0)
    expect(data.showNotesAskedFor(previewEp1.id)).toBe(0)
    expect(data.episodeStatesObservedFor(previewEp1.podcastId)).toBe(0)
    expect(data.stateWrites()).toEqual([])
    expect(device.storage.get('lastEpisode')).toBeNull()
    expect(device.storage.get('unsynced')).toBeNull()
  })

  it('automatically removes native StoredChange records for a preview episode without calling saveEpisodeState', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [previewEp1] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1],
    })
    const app = await launchIphone(data)
    await openPreview(app.user)

    await app.user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await waitFor(() => expect(app.audio.loaded?.episode.id).toBe(previewEp1.id))
    act(() => app.audio.playTo(420, 1800))

    // Pausing makes native code store a 'position' StoredChange; JS must clear it via changes.remove without calling saveEpisodeState.
    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
    await waitFor(() => expect(app.native.changes.stored).toEqual([]))
    expect(data.stateWrites()).toEqual([])
    expect(data.savedState(previewEp1.id)).toBeUndefined()

    // Background play + finish emits 'position' and 'finished' changes; returning to foreground clears them all with zero writes.
    await app.user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
    await setIphoneVisibility(app, 'hidden')
    act(() => app.audio.playTo(900, 1800))
    act(() => app.audio.playToEnd())
    expect(app.native.changes.stored.length).toBeGreaterThan(0)

    await setIphoneVisibility(app, 'visible')
    await waitFor(() => expect(app.native.changes.stored).toEqual([]))
    expect(data.stateWrites()).toEqual([])
    expect(data.savedState(previewEp1.id)).toBeUndefined()
    expect(app.device.storage.get('lastEpisode')).toBeNull()
    expect(app.device.storage.get('unsynced')).toBeNull()
  })

  it('clears leftover preview StoredChange records (position, finished, taken) on launch without calling saveEpisodeState', async () => {
    const data = fakeDataApi()
    const native = new FakeNativeBridge()
    const previewPid = previewPodcastId(rome.feedUrl)
    const previewEid = previewEpisodeId(rome.feedUrl, 'ep-1')
    native.changes.store({ kind: 'position', at: Date.parse('2026-10-01T09:00:00.000Z'), episodeId: previewEid, podcastId: previewPid, position: 150 })
    native.changes.store({ kind: 'finished', at: Date.parse('2026-10-01T09:10:00.000Z'), episodeId: previewEid, podcastId: previewPid, position: 1800 })
    native.changes.store({ kind: 'taken', at: Date.parse('2026-10-01T09:11:00.000Z'), episodeId: previewEid, podcastId: previewPid })

    await launchIphone(data, native)

    await waitFor(() => expect(native.changes.stored).toEqual([]))
    expect(data.stateWrites()).toEqual([])
    expect(data.savedState(previewEid)).toBeUndefined()
  })

  it('advances to the upcoming queue when a preview episode finishes on iPhone, clearing the preview change without saving it', async () => {
    const data = fakeDataApi()
    const libraryShowId = data.seedPodcast('https://feeds.example.com/library.xml', {
      title: 'Library Show',
      artworkUrl: 'https://cdn.example.com/library.jpg',
    })
    const [queuedId] = data.ingest(libraryShowId, [
      {
        title: 'Queued Episode',
        publishedAt: '2026-10-02T08:00:00.000Z',
        durationSeconds: 1200,
        enclosureUrl: 'https://media.example.com/library/queued.mp3',
      },
    ])
    data.listInDirectory(rome)
    const [previewEp1] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1],
    })
    const { audio, native, user } = await launchIphone(data)

    // Queue the library episode.
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: /Library Show/ }))
    await screen.findByRole('list', { name: 'Episodes' })
    await chooseAction(user, episodeRow('Queued Episode'), 'Add to queue')
    await waitFor(() => expect(audio.queue).toHaveLength(1))
    const writesBeforePreview = data.stateWrites().length

    // Play the preview episode and let native audio finish it.
    await openPreview(user)
    await user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await waitFor(() => expect(audio.loaded?.episode.id).toBe(previewEp1.id))
    act(() => audio.playTo(60, 1800))

    act(() => audio.playToEnd())

    // Native audio advances to the queued library episode; preview change is removed with no write, library episode is dequeued.
    await waitFor(() => expect(audio.loaded?.episode.id).toBe(queuedId))
    await waitFor(() => expect(native.changes.stored).toEqual([]))
    expect(miniPlayer()).toHaveTextContent('Queued Episode')
    expect(data.savedState(previewEp1.id)).toBeUndefined()
    expect(data.savedState(queuedId)).toMatchObject({ queueOrder: null })
    expect(data.stateWrites().slice(writesBeforePreview)).toEqual([{ queueOrder: null }])
  })

  it('still recognizes a preview episode by podcastId if the page reloads beside native audio without the preview flag', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [previewEp1] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1],
    })
    const native = new FakeNativeBridge()
    const device = new FakeDevice()
    const firstPage = await launchIphone(data, native, device)
    await openPreview(firstPage.user)
    await firstPage.user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await waitFor(() => expect(native.audio.loaded?.episode.id).toBe(previewEp1.id))
    act(() => native.audio.playTo(90, 1800))

    // Simulate Swift dropping unknown optional fields like `preview` when the page reloads beside native audio.
    if (native.audio.loaded) {
      const { preview: _dropped, ...swiftEpisode } = native.audio.loaded.episode
      native.audio.loaded = { ...native.audio.loaded, episode: swiftEpisode }
    }
    native.endPage()
    firstPage.unmount()

    const reloaded = await launchIphone(data, native, device)
    expect(await screen.findByRole('region', { name: 'Mini player' })).toHaveTextContent(ep1.title)
    await reloaded.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(ep1.title) }))

    // Embedded chapters still work and backend chapters/show-notes/states are still skipped.
    act(() => native.audio.readChapters(embedded))
    expect(await screen.findByRole('button', { name: 'Chapter 1 of 3: Embedded intro. Show all chapters' })).toBeInTheDocument()
    await reloaded.user.click(screen.getByRole('button', { name: 'Pause' }))
    await waitFor(() => expect(native.changes.stored).toEqual([]))

    expect(data.publishedChaptersAskedFor(previewEp1.id)).toBe(0)
    expect(data.showNotesAskedFor(previewEp1.id)).toBe(0)
    expect(data.episodeStatesObservedFor(previewEp1.podcastId)).toBe(0)
    expect(data.stateWrites()).toEqual([])
    expect(device.storage.get('lastEpisode')).toBeNull()
  })
})
