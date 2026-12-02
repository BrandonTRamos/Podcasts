import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import type { Cue } from './services'
import { withSessionMemory } from './sessionMemory'
import { FakeAudio, fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeWebServices } from './test/fakes'
import { chooseAction, chooseLibraryAction, openLibrary, openShowNotes } from './test/ui'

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
  const audio = new FakeAudio()
  render(<App services={fakeWebServices({ auth, data, audio, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
  await reopenEpisode(user)
  return { audio, data, device, episodeId, user }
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

describe('the Transcript pill', () => {
  it('shows beside Notes and Links for an episode with a transcript', async () => {
    await openEpisode({ transcript: cues })

    const sections = await screen.findByRole('group', { name: 'Show notes sections' })
    expect(within(sections).getAllByRole('button').map((button) => button.textContent)).toEqual(['Notes', 'Links', 'Transcript'])
  })

  it('doesn’t show for an episode without one', async () => {
    await openEpisode()

    const sections = await screen.findByRole('group', { name: 'Show notes sections' })
    expect(within(sections).queryByRole('button', { name: 'Transcript' })).not.toBeInTheDocument()
  })

  it('shows, with the others, for an episode with a transcript and no show notes', async () => {
    const { user } = await openEpisode({ showNotes: null, transcript: cues })

    expect(await screen.findByRole('region', { name: 'Show notes' })).toHaveTextContent('This episode has no show notes.')
    await chooseTranscript(user)
    expect(await within(transcriptCard()).findByText('Welcome to the show.')).toBeInTheDocument()
  })
})

describe('an episode’s transcript', () => {
  it('is asked for only once Transcript is chosen, and says so while it loads', async () => {
    const data = fakeDataApi()
    const { episodeId, user } = await openEpisode({ data, transcript: cues })
    await screen.findByRole('group', { name: 'Show notes sections' })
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
    const { audio, user } = await openEpisode({ transcript: cues })
    await chooseTranscript(user)

    await user.click(await within(transcriptCard()).findByRole('button', { name: 'Play from 1:05' }))

    expect(audio.src).toBe(episode.enclosureUrl)
    expect(audio.currentTime).toBe(65)
    expect(audio.paused).toBe(false)
    await user.click(within(transcriptCard()).getByRole('button', { name: 'Play from 1:02:05' }))
    expect(audio.currentTime).toBe(3725)
    expect(audio.loads).toBe(1)
  })

  it('are disabled offline when the episode has no download', async () => {
    const { audio, device, user } = await openEpisode({ transcript: cues })
    await chooseTranscript(user)
    const time = await within(transcriptCard()).findByRole('button', { name: 'Play from 1:05' })

    act(() => device.goOffline())

    expect(time).toBeDisabled()
    await user.click(time)
    expect(audio.src).toBe('')
  })

  it('play the downloaded copy while offline', async () => {
    const device = new FakeDevice()
    device.network.host(episode.enclosureUrl, new Uint8Array(1000))
    const { audio, user } = await openEpisode({ device, transcript: cues })
    await chooseTranscript(user)
    await within(transcriptCard()).findByText('Welcome to the show.')
    await user.click(screen.getByRole('button', { name: `Back to ${show.title}` }))
    await chooseAction(user, screen.getByRole('list', { name: 'Episodes' }), 'Download')
    await screen.findByText('Downloaded')
    await reopenEpisode(user)
    act(() => device.goOffline())

    await chooseTranscript(user)
    await user.click(await within(transcriptCard()).findByRole('button', { name: 'Play from 1:05' }))

    expect(audio.src).toMatch(/^blob:/)
    expect(audio.currentTime).toBe(65)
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
