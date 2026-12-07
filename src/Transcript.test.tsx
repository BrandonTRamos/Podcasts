import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import type { Cue } from './services'
import { withSessionMemory } from './sessionMemory'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { storedAt } from './test/fakeNativeDownloads'
import { download, playback } from './test/nativePlayback'
import { chooseLibraryAction, openLibrary, openShowNotes } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', author: 'Example Media' }
const episode = {
  title: 'Episode 12: Transcripts',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 3723,
  enclosureUrl: 'https://media.example.com/show/ep12.mp3',
}

const cues: Cue[] = [
  { startSeconds: 0, speaker: 'Ann', text: 'Welcome to the show.' },
  { startSeconds: 65, speaker: 'Ann', text: 'Today, transcripts.' },
  { startSeconds: 3725, speaker: 'Bob', text: 'Thanks for having me.' },
  { startSeconds: null, text: 'A passage with no time.' },
]

/** A transcript to search: each word below is in some cues and not others. */
const searchable: Cue[] = [
  { startSeconds: 0, speaker: 'Ann', text: 'Welcome to the show.' },
  { startSeconds: 30, speaker: 'Bob', text: 'Thanks for the invite, Ann.' },
  { startSeconds: 60, speaker: 'Bob', text: 'Glad to be here.' },
  { startSeconds: 90, text: 'Then the news.' },
]

type User = ReturnType<typeof userEvent.setup>

/**
 * Signs in to a library holding one show with one episode, given these show
 * notes and this transcript (none when not given), and opens the episode's screen.
 */
async function openEpisode({
  data = fakeDataApi(),
  device = new FakeDevice(),
  showNotes = '<p>Notes.</p>',
  transcript,
}: {
  data?: FakeDataApi
  device?: FakeDevice
  showNotes?: string | null
  transcript?: Cue[]
} = {}) {
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [episodeId] = data.ingest(podcastId, [{ ...episode, showNotes, transcript }])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
  await reopenEpisode(user)
  return { native, data, device, episodeId, user }
}

/** Opens the episode's screen from the show's list. */
async function reopenEpisode(user: User) {
  const [item] = within(await screen.findByRole('list', { name: 'Episodes' })).getAllByRole('listitem')
  await openShowNotes(user, item)
  await screen.findByRole('heading', { level: 1, name: episode.title })
}

async function chooseTranscript(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Transcript' }))
}

const transcriptCard = () => screen.getByRole('region', { name: 'Transcript' })

/** Each cue shown: its time button's name (if any), the speaker shown (if any), and its text. */
function cuesShown() {
  return within(transcriptCard())
    .getAllByRole('listitem')
    .map((item) => ({
      time: within(item).queryByRole('button')?.getAttribute('aria-label') ?? null,
      speaker: item.querySelector('.transcript-speaker')?.textContent ?? null,
      text: item.querySelector('.transcript-text')?.textContent ?? null,
    }))
}

/** The text of each mark in each cue shown, speaker first. */
function marksShown() {
  return within(transcriptCard())
    .getAllByRole('listitem')
    .map((item) => Array.from(item.querySelectorAll('mark'), (mark) => mark.textContent))
}

describe('the Transcript pill', () => {
  it('shows beside Notes and Links for an episode with a transcript', async () => {
    await openEpisode({ transcript: cues })

    const sections = await screen.findByRole('group', { name: 'Episode sections' })
    expect(within(sections).getAllByRole('button').map((button) => button.textContent)).toEqual(['Notes', 'Links', 'Transcript'])
  })

  it('doesn’t show for an episode without one', async () => {
    await openEpisode()

    const sections = await screen.findByRole('group', { name: 'Episode sections' })
    expect(within(sections).queryByRole('button', { name: 'Transcript' })).not.toBeInTheDocument()
  })

  it('shows, with the others, for an episode with a transcript and no show notes', async () => {
    const { user } = await openEpisode({ showNotes: null, transcript: cues })

    expect(await screen.findByRole('region', { name: 'Show notes' })).toHaveTextContent('This episode has no show notes.')
    await chooseTranscript(user)
    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()
  })

  it('shows when the episode’s screen is opened from now playing', async () => {
    const { user } = await openEpisode({ transcript: cues })
    await user.click(screen.getByRole('button', { name: 'Play' }))
    await user.click(screen.getByRole('button', { name: `Back to ${show.title}` }))
    await user.click(within(screen.getByRole('region', { name: 'Mini player' })).getByRole('button', { name: new RegExp(episode.title) }))

    await user.click(screen.getByRole('button', { name: 'Show notes' }))

    await screen.findByRole('button', { name: 'Back to Now Playing' })
    await chooseTranscript(user)
    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()
  })
})

describe('an episode’s transcript', () => {
  it('is asked for only once Transcript is chosen, and says so while it loads', async () => {
    const data = fakeDataApi()
    const { episodeId, user } = await openEpisode({ data, transcript: cues })
    await screen.findByRole('group', { name: 'Episode sections' })
    expect(data.transcriptAskedFor(episodeId)).toBe(0)
    data.holdTranscripts()

    await chooseTranscript(user)

    expect(screen.getByRole('button', { name: 'Transcript' })).toHaveAttribute('aria-pressed', 'true')
    expect(transcriptCard()).toHaveTextContent('Loading the transcript…')
    expect(data.transcriptAskedFor(episodeId)).toBe(1)
    await act(async () => data.releaseTranscripts())
    expect(within(transcriptCard()).getByText('Welcome to the show.')).toBeInTheDocument()
  })

  it('shows each cue’s time as a button, its speaker when it changes, and its text', async () => {
    const { user } = await openEpisode({ transcript: cues })

    await chooseTranscript(user)

    await within(transcriptCard()).findByText('Welcome to the show.')
    expect(cuesShown()).toEqual([
      { time: 'Play from 0:00', speaker: 'Ann', text: 'Welcome to the show.' },
      { time: 'Play from 1:05', speaker: null, text: 'Today, transcripts.' },
      { time: 'Play from 1:02:05', speaker: 'Bob', text: 'Thanks for having me.' },
      { time: null, speaker: null, text: 'A passage with no time.' },
    ])
    expect(within(transcriptCard()).getByRole('button', { name: 'Play from 1:05' })).toHaveTextContent('1:05')
  })

  it('shows a plain text transcript as its paragraphs, with no time buttons', async () => {
    const paragraphs: Cue[] = [
      { startSeconds: null, text: 'Welcome to the show. This is the first paragraph.' },
      { startSeconds: null, text: 'Ann: and this, the second.' },
    ]
    const { user } = await openEpisode({ transcript: paragraphs })

    await chooseTranscript(user)

    await within(transcriptCard()).findByText('Welcome to the show. This is the first paragraph.')
    expect(cuesShown()).toEqual([
      { time: null, speaker: null, text: 'Welcome to the show. This is the first paragraph.' },
      { time: null, speaker: null, text: 'Ann: and this, the second.' },
    ])
    expect(within(transcriptCard()).queryAllByRole('button')).toEqual([])
  })

  it('says so when the episode turns out to have none', async () => {
    const { user } = await openEpisode({ transcript: [] })

    await chooseTranscript(user)

    expect(await within(transcriptCard()).findByText('This episode has no transcript.')).toBeInTheDocument()
  })

  it('says so when it can’t be loaded, and offers to try again', async () => {
    const data = fakeDataApi()
    data.failTranscripts()
    const { episodeId, user } = await openEpisode({ data, transcript: cues })

    await chooseTranscript(user)

    expect(await within(transcriptCard()).findByRole('alert')).toHaveTextContent('Couldn’t load the transcript.')
    data.repairTranscripts()
    await user.click(within(transcriptCard()).getByRole('button', { name: 'Try again' }))
    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()
    expect(data.transcriptAskedFor(episodeId)).toBe(2)
  })

  it('shows its text and speakers as text, so nothing in it runs or loads', async () => {
    const hostile: Cue[] = [
      {
        startSeconds: 1,
        speaker: '<img src=x onerror="alert(1)">',
        text: '<script>alert(1)</script><a href="javascript:alert(1)">click</a> &amp; <b>bold</b>',
      },
    ]
    const { user } = await openEpisode({ transcript: hostile })

    await chooseTranscript(user)

    const card = transcriptCard()
    await within(card).findByText(hostile[0].text)
    expect(within(card).getByText(hostile[0].speaker!)).toBeInTheDocument()
    expect(card.querySelectorAll('script, img, a, b, [onerror], [href]')).toHaveLength(0)
  })
})

describe('a transcript’s times', () => {
  it('play the episode from that time, as a show-notes timestamp does', async () => {
    const { native, user } = await openEpisode({ transcript: cues })
    await chooseTranscript(user)

    await user.click(await within(transcriptCard()).findByRole('button', { name: 'Play from 1:05' }))

    expect(playback(native)).toMatchObject({ address: episode.enclosureUrl, position: 65, playing: true })
    await user.click(within(transcriptCard()).getByRole('button', { name: 'Play from 1:02:05' }))
    expect(playback(native).position).toBe(3725)
    expect(playback(native).loads).toBe(1)
  })

  it('are disabled offline when the episode has no download', async () => {
    const { native, device, user } = await openEpisode({ transcript: cues })
    await chooseTranscript(user)
    const time = await within(transcriptCard()).findByRole('button', { name: 'Play from 1:05' })

    act(() => device.goOffline())

    expect(time).toBeDisabled()
    await user.click(time)
    expect(playback(native).address).toBeNull()
  })

  it('play the downloaded copy while offline', async () => {
    const device = new FakeDevice()
    const app = await openEpisode({ device, transcript: cues })
    const { native, user } = app
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')
    await user.click(screen.getByRole('button', { name: `Back to ${show.title}` }))
    await download(app, episode.title, screen.getByRole('list', { name: 'Episodes' }))
    await screen.findByText('Downloaded')
    await reopenEpisode(user)
    act(() => device.goOffline())

    await chooseTranscript(user)
    await user.click(await within(transcriptCard()).findByRole('button', { name: 'Play from 1:05' }))

    expect(playback(native).address).toBe(storedAt(episode.title))
    expect(playback(native).position).toBe(65)
  })
})

describe('a transcript is asked for once a session', () => {
  it('showing it at once when opened again, from memory only', async () => {
    const { data, device, episodeId, user } = await openEpisode({ transcript: cues })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')
    const stored = device.storage.keys()

    await user.click(screen.getByRole('button', { name: 'Notes' }))
    await chooseTranscript(user)
    expect(within(transcriptCard()).getByText('Welcome to the show.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: `Back to ${show.title}` }))
    await reopenEpisode(user)
    await chooseTranscript(user)
    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()

    expect(data.transcriptAskedFor(episodeId)).toBe(1)
    expect(device.storage.keys()).toEqual(stored)
    expect(stored.join(' ')).not.toMatch(/transcript/i)
  })

  it('asking again after a failure', async () => {
    const data = fakeDataApi()
    data.failTranscripts()
    const { episodeId, user } = await openEpisode({ data, transcript: cues })
    await chooseTranscript(user)
    await within(transcriptCard()).findByRole('alert')
    data.repairTranscripts()

    await user.click(screen.getByRole('button', { name: `Back to ${show.title}` }))
    await reopenEpisode(user)
    await chooseTranscript(user)

    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()
    expect(data.transcriptAskedFor(episodeId)).toBe(2)
  })

  it('and again after signing out and in', async () => {
    const { data, episodeId, user } = await openEpisode({ transcript: cues })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')

    await user.click(screen.getByRole('button', { name: `Back to ${show.title}` }))
    await openLibrary(user)
    await chooseLibraryAction(user, 'Sign out')
    await user.type(await screen.findByLabelText('Email'), owner.email)
    await user.type(screen.getByLabelText('Password'), owner.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
    await reopenEpisode(user)
    await chooseTranscript(user)

    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()
    expect(data.transcriptAskedFor(episodeId)).toBe(2)
  })
})

describe('the transcripts remembered', () => {
  it('are those of the last 3 episodes asked about', async () => {
    const backend = fakeDataApi()
    const podcastId = backend.seedPodcast('https://feeds.example.com/show.xml', show)
    const ids = backend.ingest(podcastId, Array.from({ length: 5 }, (_, i) => ({ ...episode, title: `Episode ${i}`, transcript: cues })))
    const data = withSessionMemory(backend)
    const askAbout = async (...indexes: number[]) => {
      for (const i of indexes) await data.getTranscript(ids[i])
    }

    // 0, 1, 2, then 0 again, making 1 the one asked about longest ago; then 3 makes 1 forgotten.
    await askAbout(0, 1, 2, 0, 3)
    await askAbout(0, 2, 3)
    expect([0, 2, 3].map((i) => backend.transcriptAskedFor(ids[i]))).toEqual([1, 1, 1])
    await askAbout(1)
    expect(backend.transcriptAskedFor(ids[1])).toBe(2)
  })
})

const searchField = () => within(transcriptCard()).queryByRole('searchbox', { name: 'Search the transcript' })

describe('searching a transcript', () => {
  it('has a field once the transcript has loaded, and none while it loads or when it failed', async () => {
    const data = fakeDataApi()
    data.holdTranscripts()
    data.failTranscripts()
    const { user } = await openEpisode({ data, transcript: cues })

    await chooseTranscript(user)
    expect(transcriptCard()).toHaveTextContent('Loading the transcript…')
    expect(searchField()).not.toBeInTheDocument()
    await act(async () => data.releaseTranscripts())
    await within(transcriptCard()).findByRole('alert')
    expect(searchField()).not.toBeInTheDocument()

    data.repairTranscripts()
    await user.click(within(transcriptCard()).getByRole('button', { name: 'Try again' }))
    await within(transcriptCard()).findByText('Welcome to the show.')
    expect(searchField()).toBeInTheDocument()
  })

  it('shows only the passages with every word, in order, whatever the case, counting the speaker as part of the passage', async () => {
    const { user } = await openEpisode({ transcript: searchable })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')

    await user.type(searchField()!, 'THE')
    expect(cuesShown().map((cue) => cue.text)).toEqual(['Welcome to the show.', 'Thanks for the invite, Ann.', 'Then the news.'])

    await user.type(searchField()!, ' ann')
    expect(cuesShown().map((cue) => cue.text)).toEqual(['Welcome to the show.', 'Thanks for the invite, Ann.'])

    await user.clear(searchField()!)
    await user.type(searchField()!, 'bob invite')
    expect(cuesShown().map((cue) => cue.text)).toEqual(['Thanks for the invite, Ann.'])
  })

  it('marks each match, in the speaker and the text, and shows each result’s speaker', async () => {
    const { user } = await openEpisode({ transcript: searchable })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')

    await user.type(searchField()!, 'the an')

    expect(cuesShown()).toEqual([
      { time: 'Play from 0:00', speaker: 'Ann', text: 'Welcome to the show.' },
      { time: 'Play from 0:30', speaker: 'Bob', text: 'Thanks for the invite, Ann.' },
    ])
    expect(marksShown()).toEqual([['An', 'the'], ['the', 'An']])

    await user.clear(searchField()!)
    await user.type(searchField()!, 'bob')
    expect(cuesShown().map((cue) => cue.speaker)).toEqual(['Bob', 'Bob'])
  })

  it('marks whole letters, ignoring accents and apostrophes as the search does', async () => {
    const { user } = await openEpisode({
      transcript: [{ startSeconds: 0, speaker: 'Zoë', text: 'Café with O’Brien, and a cafe\u0301 too.' }],
    })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText(/Café with/)

    await user.type(searchField()!, 'zoe CAFE obrien')

    expect(marksShown()).toEqual([['Zoë', 'Café', 'O’Brien', 'cafe\u0301']])
    expect(cuesShown()[0].text).toBe('Café with O’Brien, and a cafe\u0301 too.')
  })

  it('shows a transcript, or a search, full of markup as text', async () => {
    const hostile: Cue[] = [
      { startSeconds: 1, speaker: '<img src=x onerror="alert(1)">', text: '<script>alert(1)</script> <b>bold</b> &amp;' },
    ]
    const { user } = await openEpisode({ transcript: hostile })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText(hostile[0].text)

    await user.type(searchField()!, '<b>script</b> img')

    const card = transcriptCard()
    expect(cuesShown()).toEqual([{ time: 'Play from 0:01', speaker: hostile[0].speaker!, text: hostile[0].text }])
    expect(marksShown()).toEqual([['img', 'script', 'script', 'b', 'b', 'b']])
    expect(card.querySelectorAll('script, img, b, [onerror], [src]')).toHaveLength(0)
  })

  it('says, and announces, how many passages match, or that none does, and shows them all again once cleared', async () => {
    const { user } = await openEpisode({ transcript: searchable })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')
    const status = within(transcriptCard()).getByRole('status')
    expect(status).toHaveTextContent(/^$/)

    await user.type(searchField()!, 'the')
    expect(status).toHaveTextContent('3 passages match.')
    await user.type(searchField()!, ' ann')
    expect(status).toHaveTextContent('2 passages match.')
    await user.type(searchField()!, ' welcome')
    expect(status).toHaveTextContent('1 passage matches.')
    await user.type(searchField()!, ' zebra')
    expect(status).toHaveTextContent('Nothing in the transcript matches “the ann welcome zebra”.')
    expect(within(transcriptCard()).queryByRole('listitem')).not.toBeInTheDocument()

    await user.clear(searchField()!)
    expect(status).toHaveTextContent(/^$/)
    expect(cuesShown().map((cue) => cue.speaker)).toEqual(['Ann', 'Bob', null, null])
    expect(marksShown().flat()).toEqual([])
  })

  it('leaves the results’ times playing from there, and disabled offline without a download', async () => {
    const { native, device, user } = await openEpisode({ transcript: searchable })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')
    await user.type(searchField()!, 'glad')

    await user.click(within(transcriptCard()).getByRole('button', { name: 'Play from 1:00' }))
    expect(playback(native).address).toBe(episode.enclosureUrl)
    expect(playback(native).position).toBe(60)

    act(() => device.goOffline())
    expect(within(transcriptCard()).getByRole('button', { name: 'Play from 1:00' })).toBeDisabled()
  })

  it('keeps the words while the episode’s screen is open, through a change of pill, and forgets them when it is opened again', async () => {
    const { data, episodeId, user } = await openEpisode({ transcript: searchable })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')
    await user.type(searchField()!, 'glad')

    await user.click(screen.getByRole('button', { name: 'Notes' }))
    await chooseTranscript(user)
    expect(searchField()).toHaveValue('glad')
    expect(cuesShown().map((cue) => cue.text)).toEqual(['Glad to be here.'])

    await user.click(screen.getByRole('button', { name: `Back to ${show.title}` }))
    await reopenEpisode(user)
    await chooseTranscript(user)
    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()
    expect(searchField()).toHaveValue('')
    expect(cuesShown()).toHaveLength(searchable.length)
    // The search is of the transcript already loaded: nothing more is asked for.
    expect(data.transcriptAskedFor(episodeId)).toBe(1)
    expect(data.episodeSearches()).toEqual([])
  })

  it('keeps up with typing in a transcript of several hundred passages', async () => {
    const long: Cue[] = Array.from({ length: 800 }, (_, i) => ({
      startSeconds: i * 15,
      speaker: i % 2 ? 'Ann' : 'Bob',
      text: `Passage number ${i}, about ${i % 7 === 0 ? 'rivers' : 'mountains'} and the weather in some detail, as people say.`,
    }))
    const { user } = await openEpisode({ transcript: long })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText(long[0].text)

    const started = performance.now()
    await user.type(searchField()!, 'rivers ann')
    const took = performance.now() - started

    // 800 / 7 rounded up have rivers; of those, the odd ones are Ann's.
    expect(within(transcriptCard()).getByRole('status')).toHaveTextContent('57 passages match.')
    expect(cuesShown()[0].text).toBe(long[7].text)
    // Generous, for a slow machine: ten keystrokes, each filtering 800 passages and rendering the results.
    expect(took).toBeLessThan(5000)
  })
})
