import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { KEEP_PLACE_MS } from './keptPlace'
import { previewEpisodeId, previewPodcastId } from './services'
import {
  FakeAudio,
  fakeAuth,
  fakeDataApi,
  FakeDevice,
  fakeIphoneServices,
  FakeMediaSession,
  FakeNativeBridge,
  fakeWebServices,
} from './test/fakes'
import { loadLength, playback, playTo } from './test/nativePlayback'
import { chooseAction, episodeRow, miniPlayer, openLibrary, openPreview } from './test/ui'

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
  enclosureUrl: 'https://media.example.com/rome/ep1.mp3',
  showNotes:
    '<p>We begin with Romulus.</p><ul><li>00:00 Founding myth</li><li>05:00 Seven hills</li><li>15:00 Early kings</li></ul>',
}

const ep2 = {
  title: 'Episode 2: Youthful Indiscretions',
  publishedAt: '2026-09-24T08:00:00.000Z',
  durationSeconds: 1500,
  enclosureUrl: 'https://media.example.com/rome/ep2.mp3',
  showNotes: '<p>Notes for episode 2.</p>',
}

async function renderSignedIn(
  data = fakeDataApi(),
  {
    device = new FakeDevice(),
    audio = new FakeAudio(),
    mediaSession = new FakeMediaSession(),
  }: { device?: FakeDevice; audio?: FakeAudio; mediaSession?: FakeMediaSession } = {},
) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const { unmount } = render(<App services={fakeWebServices({ auth, data, device, audio, mediaSession })} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  return { data, device, audio, mediaSession, user: userEvent.setup(), unmount }
}

async function renderSignedInOnIphone(data = fakeDataApi(), { device = new FakeDevice() }: { device?: FakeDevice } = {}) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const { unmount } = render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  return { data, device, native, user: userEvent.setup(), unmount }
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

describe('ephemeral playback from PreviewScreen', () => {
  it('stream-plays and pauses a preview episode via title and circle button, through MiniPlayer, NowPlayingScreen, and lock-screen controls', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      description: 'Weekly history of ancient Rome.',
      episodes: [ep1, ep2],
    })
    const { native, user } = await renderSignedInOnIphone(data)
    await openPreview(user, rome.title)

    const row1 = episodeRow(ep1.title)
    // Play circle button exists beside the title.
    expect(row1.querySelector('button.play-circle')).not.toBeNull()

    // Tapping the episode title starts streaming.
    await user.click(within(row1).getByRole('button', { name: ep1.title }))

    expect(playback(native)).toMatchObject({ address: ep1.enclosureUrl, playing: true })
    expect(miniPlayer()).toHaveTextContent(ep1.title)
    expect(miniPlayer()).toHaveTextContent(rome.title)
    expect(miniPlayer().querySelector('img')).toHaveAttribute('src', rome.artworkUrl)
    expect(within(miniPlayer()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    // What the lock screen shows.
    expect(native.audio.loaded?.episode.title).toBe(ep1.title)
    expect(native.audio.loaded?.episode.podcastTitle).toBe(rome.title)

    // The playing row offers a Pause button that pauses playback.
    await user.click(within(row1).getByRole('button', { name: `Pause ${ep1.title}` }))
    expect(playback(native).playing).toBe(false)
    expect(within(miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()

    // Tapping the Play circle button resumes playback.
    await user.click(row1.querySelector('button.play-circle') as HTMLElement)
    expect(playback(native).playing).toBe(true)

    // Open Now Playing and exercise seek, skip, speed, and lock-screen controls.
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(ep1.title) }))
    const nowPlaying = screen.getByRole('main')
    expect(within(nowPlaying).getByRole('heading', { name: ep1.title })).toBeInTheDocument()
    expect(nowPlaying).toHaveTextContent(rome.title)

    await playTo(native, 300, 1800)

    fireEvent.change(within(nowPlaying).getByRole('slider', { name: 'Seek' }), { target: { value: '600' } })
    await waitFor(() => expect(playback(native).position).toBe(600))

    await user.click(within(nowPlaying).getByRole('button', { name: 'Skip forward 30 seconds' }))
    expect(playback(native).position).toBe(630)

    await user.click(within(nowPlaying).getByRole('button', { name: 'Skip back 15 seconds' }))
    expect(playback(native).position).toBe(615)

    await user.click(within(nowPlaying).getByRole('button', { name: /Change speed/ }))
    fireEvent.change(within(nowPlaying).getByRole('slider', { name: 'Playback speed' }), { target: { value: '1.5' } })
    await waitFor(() => expect(native.audio.speed).toBe(1.5))

    // Lock-screen pause/play controls work. Native code acts on them alone, and the app shows it.
    await act(async () => native.audio.useControl('pause'))
    expect(playback(native).playing).toBe(false)
    expect(within(nowPlaying).getByRole('button', { name: 'Play' })).toBeInTheDocument()
    await act(async () => native.audio.useControl('play'))
    expect(playback(native).playing).toBe(true)
  })

  it('pauses a playing preview episode when its title is tapped, and resumes when tapped again', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1, ep2],
    })
    const { native, user } = await renderSignedInOnIphone(data)
    await openPreview(user, rome.title)

    const titleButton = () => within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title })

    await user.click(titleButton())
    expect(playback(native).playing).toBe(true)
    expect(within(miniPlayer()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()

    // Tapping the playing episode's title pauses playback.
    await user.click(titleButton())
    expect(playback(native).playing).toBe(false)
    expect(within(miniPlayer()).getByRole('button', { name: 'Play' })).toBeInTheDocument()

    // Tapping the title again resumes playback.
    await user.click(titleButton())
    expect(playback(native).playing).toBe(true)
    expect(within(miniPlayer()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })
})

describe('preview EpisodeScreen Play button and timestamp seeks', () => {
  it('starts ephemeral playback from the Play button and seeks or starts from show-notes timestamps without backend fetches', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [previewEp1, previewEp2] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1, ep2],
    })
    const { native, user } = await renderSignedInOnIphone(data)
    await openPreview(user, rome.title)

    // Open preview episode 1's show notes directly (not yet playing).
    await user.click(screen.getByRole('button', { name: `Show notes for ${ep1.title}` }))
    expect(await screen.findByRole('heading', { level: 1, name: ep1.title })).toBeInTheDocument()

    // Tapping a timestamp starts ephemeral playback directly at that time.
    await user.click(screen.getByRole('button', { name: 'Seek to 05:00' }))
    expect(playback(native)).toMatchObject({ address: ep1.enclosureUrl, playing: true, position: 300 })
    expect(miniPlayer()).toHaveTextContent(ep1.title)
    expect(miniPlayer()).toHaveTextContent(rome.title)

    // Tapping another timestamp while loaded seeks it.
    await loadLength(native, 1800)
    await user.click(screen.getByRole('button', { name: 'Seek to 15:00' }))
    expect(playback(native).position).toBe(900)

    // Go back, open episode 2's show notes, and use its Play button.
    await user.click(screen.getByRole('button', { name: `Back to ${rome.title}` }))
    await user.click(screen.getByRole('button', { name: `Show notes for ${ep2.title}` }))
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'Play' }))

    expect(playback(native)).toMatchObject({ address: ep2.enclosureUrl, playing: true })
    expect(miniPlayer()).toHaveTextContent(ep2.title)

    // Zero backend show-notes or episode-state fetches.
    expect(data.showNotesAskedFor(previewEp1.id)).toBe(0)
    expect(data.showNotesAskedFor(previewEp2.id)).toBe(0)
    expect(data.episodeStatesObservedFor(previewEp1.podcastId)).toBe(0)
  })
})

describe('NowPlayingScreen chapters and Info for preview episodes', () => {
  it('shows show-notes chapters from in-memory showNotes without calling getPublishedChapters or getShowNotes, and Info opens preview EpisodeScreen', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [previewEp1] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1],
    })
    const { native, user } = await renderSignedInOnIphone(data)
    await openPreview(user, rome.title)

    await user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await playTo(native, 10, 1800)
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(ep1.title) }))

    // Show-notes chapters appear immediately from in-memory showNotes.
    expect(await screen.findByRole('button', { name: 'Chapter 1 of 3: Founding myth. Show all chapters' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next chapter' }))
    expect(playback(native).position).toBe(300)
    expect(screen.getByRole('button', { name: 'Chapter 2 of 3: Seven hills. Show all chapters' })).toBeInTheDocument()

    // Zero backend published-chapters or show-notes requests.
    expect(data.publishedChaptersAskedFor(previewEp1.id)).toBe(0)
    expect(data.showNotesAskedFor(previewEp1.id)).toBe(0)

    // Tapping Info opens preview EpisodeScreen with its in-memory show notes and no Download or Transcript.
    await user.click(screen.getByRole('button', { name: 'Show notes' }))
    expect(await screen.findByRole('heading', { level: 1, name: ep1.title })).toBeInTheDocument()
    expect(screen.getByText('We begin with Romulus.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to Now Playing' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Transcript' })).not.toBeInTheDocument()
    expect(data.showNotesAskedFor(previewEp1.id)).toBe(0)
    expect(data.publishedChaptersAskedFor(previewEp1.id)).toBe(0)

    // Back returns to Now Playing.
    await user.click(screen.getByRole('button', { name: 'Back to Now Playing' }))
    expect(await screen.findByRole('button', { name: 'Close now playing' })).toBeInTheDocument()
  })
})

describe('ephemeral guarantees (no persistence, no listening state, no relaunch restoration)', () => {
  it('never calls saveEpisodeState, never adds to In Progress, never writes LAST_EPISODE_KEY or keepPlace, and does not restore on relaunch', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [previewEp1] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1],
    })
    const device = new FakeDevice()
    const { native, user, unmount } = await renderSignedInOnIphone(data, { device })
    await openPreview(user, rome.title)

    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    await user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await playTo(native, 300, 1800)
    act(() => void vi.advanceTimersByTime(KEEP_PLACE_MS + 1000))
    await playTo(native, 420)
    vi.useRealTimers()

    // Pause mid-episode: In Progress must stay empty.
    await user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
    await openLibrary(user)
    await user.click(screen.getByRole('tab', { name: 'In Progress' }))
    expect(await screen.findByText(/Nothing in progress/)).toBeInTheDocument()

    // Resume and finish the episode.
    await user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
    await act(async () => native.audio.playToEnd())

    // Zero listening state saved, nothing in storage for lastEpisode, place, or unsynced.
    expect(data.stateWrites()).toEqual([])
    expect(data.savedState(previewEp1.id)).toBeUndefined()
    expect(data.episodeStatesObservedFor(previewEp1.podcastId)).toBe(0)
    expect(device.storage.get('lastEpisode')).toBeNull()
    expect(device.storage.get('place')).toBeNull()
    expect(device.storage.get('unsynced')).toBeNull()

    // Hiding while Now Playing is open on a preview episode stores nowPlayingOpen: false.
    await openPreview(user, rome.title)
    await user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(ep1.title) }))
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    const storedView = JSON.parse(device.storage.get('view')!)
    expect(storedView.nowPlayingOpen).toBe(false)
    expect(storedView.screen).toEqual({ name: 'search' })
    expect(device.storage.get('lastEpisode')).toBeNull()

    // Relaunching restores no preview episode in MiniPlayer.
    unmount()
    Reflect.deleteProperty(document, 'visibilityState')
    await renderSignedInOnIphone(data, { device })
    expect(screen.queryByRole('region', { name: 'Mini player' })).not.toBeInTheDocument()
  })

  it('ignores any preview podcastId already in keptPlace or LAST_EPISODE_KEY at launch', async () => {
    const data = fakeDataApi()
    const device = new FakeDevice()
    const previewPid = previewPodcastId(rome.feedUrl)
    const previewEid = previewEpisodeId(rome.feedUrl, 'ep-1')
    device.storage.set(
      'place',
      JSON.stringify({
        episodeId: previewEid,
        podcastId: previewPid,
        positionSeconds: 120,
        at: '2026-10-01T10:00:00.000Z',
      }),
    )
    device.storage.set(
      'lastEpisode',
      JSON.stringify({
        id: previewEid,
        podcastId: previewPid,
        title: ep1.title,
        enclosureUrl: ep1.enclosureUrl,
        durationSeconds: ep1.durationSeconds,
        podcastTitle: rome.title,
        artworkUrl: rome.artworkUrl,
        preview: true,
      }),
    )

    await renderSignedInOnIphone(data, { device })
    await act(async () => {})

    expect(data.stateWrites()).toEqual([])
    expect(device.storage.get('place')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Mini player' })).not.toBeInTheDocument()
  })
})

describe('offline preview playback', () => {
  it('disables Play buttons and timestamp seeks with Not available offline while keeping cached description and show notes readable', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      description: 'Cached show description stays readable offline.',
      episodes: [ep1],
    })
    const device = new FakeDevice()
    const { native, user } = await renderSignedInOnIphone(data, { device })
    await openPreview(user, rome.title)

    // Go offline after the preview is loaded.
    act(() => {
      data.goOffline()
      device.goOffline()
    })

    // Cached show description remains readable on PreviewScreen.
    expect(screen.getByText('Cached show description stays readable offline.')).toBeInTheDocument()

    // Play button and tappable title are disabled with "Not available offline".
    const row1 = episodeRow(ep1.title)
    expect(within(row1).getByRole('button', { name: ep1.title })).toBeDisabled()
    expect(row1.querySelector('button.play-circle')).toBeDisabled()
    expect(within(row1).getByText('Not available offline')).toBeInTheDocument()

    // Cached show notes remain readable on preview EpisodeScreen, with Play and timestamps disabled.
    await user.click(within(row1).getByRole('button', { name: `Show notes for ${ep1.title}` }))
    expect(await screen.findByRole('heading', { level: 1, name: ep1.title })).toBeInTheDocument()
    expect(screen.getByText('We begin with Romulus.')).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Play' })).toBeDisabled()
    expect(within(screen.getByRole('main')).getByText('Not available offline')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Seek to 05:00' })).toBeDisabled()
    expect(playback(native).address).toBeNull()
  })
})

describe('subscribing mid-play and queue advance after a preview episode', () => {
  it('leaves preview playback running uninterrupted when subscribing to the podcast mid-play', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [previewEp1] = data.publishPreview(rome.feedUrl, {
      title: rome.title,
      author: rome.author,
      artworkUrl: rome.artworkUrl,
      episodes: [ep1],
    })
    const { native, user } = await renderSignedInOnIphone(data)
    await openPreview(user, rome.title)

    await user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    await playTo(native, 240, 1800)

    // Subscribe while the preview episode is playing.
    await user.click(screen.getByRole('button', { name: 'Subscribe' }))
    act(() => data.finishSubscribing())

    // Transitions to subscribed PodcastScreen while playback runs uninterrupted.
    expect(await screen.findByRole('button', { name: 'Unsubscribe' })).toBeInTheDocument()
    expect(playback(native)).toMatchObject({ address: ep1.enclosureUrl, playing: true, position: 240 })
    expect(miniPlayer()).toHaveTextContent(ep1.title)

    // Chapters and Info from Now Playing still work from in-memory metadata after PreviewScreen unmounted,
    // and playback remains ephemeral with zero listening-state writes.
    await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(ep1.title) }))
    expect(await screen.findByRole('button', { name: 'Chapter 1 of 3: Founding myth. Show all chapters' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show notes' }))
    expect(await screen.findByText('We begin with Romulus.')).toBeInTheDocument()
    expect(data.stateWrites()).toEqual([])
    expect(data.showNotesAskedFor(previewEp1.id)).toBe(0)
    expect(data.publishedChaptersAskedFor(previewEp1.id)).toBe(0)
  })

  it('advances to the upcoming queue normally when a preview episode finishes', async () => {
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
    const { audio, user } = await renderSignedIn(data)

    // Queue the library episode first.
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: /Library Show/ }))
    await screen.findByRole('list', { name: 'Episodes' })
    await chooseAction(user, episodeRow('Queued Episode'), 'Add to queue')
    const writesBeforePreview = data.stateWrites().length

    // Play the preview episode and let it finish.
    await openPreview(user, rome.title)
    await user.click(within(episodeRow(ep1.title)).getByRole('button', { name: ep1.title }))
    act(() => audio.loadMetadata(1800))
    act(() => audio.playToEnd())

    // Advances to the queued library episode and dequeues it; preview episode has no saved state.
    expect(audio.src).toBe('https://media.example.com/library/queued.mp3')
    expect(audio.paused).toBe(false)
    expect(miniPlayer()).toHaveTextContent('Queued Episode')
    expect(data.savedState(previewEp1.id)).toBeUndefined()
    expect(data.savedState(queuedId)).toMatchObject({ queueOrder: null })
    // Only the dequeue of the library episode was written after preview started (no preview writes).
    expect(data.stateWrites().slice(writesBeforePreview)).toEqual([{ queueOrder: null }])
  })
})
