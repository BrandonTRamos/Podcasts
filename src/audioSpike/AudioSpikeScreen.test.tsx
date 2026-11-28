import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Episode } from '../services'
import { AudioSpikeScreen } from './AudioSpikeScreen'
import type { NativeAudio, NativeSpike, NativeState, StoredFile } from './native'

/** Native code as the screen sees it: it keeps what it was asked, and reports what the test says. */
function fakeNative({ duration = 3600 }: { duration?: number } = {}) {
  const asked: unknown[] = []
  let state: NativeState = { status: 'paused', rate: 0 }
  let stored: StoredFile = {}
  let records = ''
  let copied = ''
  const ask = async (what: string, details?: object, change?: Partial<NativeState>) => {
    asked.push(details ? [what, details] : what)
    state = { ...state, ...change }
    return state
  }
  const audio: NativeAudio = {
    setQueue: ({ items }) =>
      ask('setQueue', items, { item: items[0].id, title: items[0].title, position: 0, duration, status: 'paused' }),
    play: () => ask('play', undefined, { status: 'playing', rate: 1 }),
    pause: () => ask('pause', undefined, { status: 'paused', rate: 0 }),
    seek: ({ position }) => ask('seek', { position }, { position }),
    setSpeed: ({ speed }) => ask('setSpeed', { speed }),
    getState: async () => state,
  }
  const spike: NativeSpike = {
    startCheck: async ({ label }) => void asked.push(['startCheck', label]),
    readRecords: async () => ({ text: records, failures: 0, lastFailure: '' }),
    clearRecords: async () => void (records = ''),
    copy: async ({ text }) => void (copied = text),
    async store({ url }) {
      asked.push(['store', url])
      return (stored = { url: 'file:///stored.mp3', bytes: 52_000_000 })
    },
    getStored: async () => stored,
  }
  return {
    audio,
    spike,
    asked,
    report: (change: Partial<NativeState>) => void (state = { ...state, ...change }),
    record: (text: string) => void (records = text),
    copied: () => copied,
  }
}

const remote = (id: string, name: string) => ({ id, url: `https://audio.example/${name}.mp3`, title: `${name}.mp3` })

async function open(native = fakeNative()) {
  const user = userEvent.setup()
  render(<AudioSpikeScreen native={native} observeEpisodes={null} />)
  await user.type(screen.getByLabelText('First item: address'), 'https://audio.example/one.mp3')
  await user.type(screen.getByLabelText('Second item: address'), 'https://audio.example/two.mp3')
  return { native, user }
}

describe('the checks', () => {
  it('the locked hour plays the last thirty minutes of the first item, with the second after it', async () => {
    const { native, user } = await open()

    await user.click(screen.getByRole('button', { name: 'Start: an hour locked' }))

    await waitFor(() => expect(native.asked).toContain('play'))
    expect(native.asked).toEqual([
      ['startCheck', 'An hour locked'],
      ['setQueue', [remote('first', 'one'), remote('second', 'two')]],
      ['setSpeed', { speed: 1 }],
      ['seek', { position: 1800 }],
      'play',
    ])
  })

  it('the owner chooses how much of the first item plays, so the advance can be tried in a minute', async () => {
    const { native, user } = await open()

    await user.clear(screen.getByLabelText('Minutes of the first item to play'))
    await user.type(screen.getByLabelText('Minutes of the first item to play'), '1')
    await user.click(screen.getByRole('button', { name: 'Start: an hour locked' }))

    await waitFor(() => expect(native.asked).toContainEqual(['seek', { position: 3540 }]))
  })

  it('play and lock at once asks for the item and for play together, with nothing loaded first', async () => {
    const { native, user } = await open()

    await user.click(screen.getByRole('button', { name: 'Start: play and lock at once' }))

    await waitFor(() => expect(native.asked).toContain('play'))
    expect(native.asked).toEqual([
      ['startCheck', 'Play and lock at once'],
      ['setQueue', [remote('first', 'one'), remote('second', 'two')]],
      ['setSpeed', { speed: 1 }],
      'play',
    ])
  })

  it('a file is stored on the phone, then played from there at the chosen speed', async () => {
    const { native, user } = await open()
    expect(screen.getByRole('button', { name: 'Start: stored file' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Store the first item on the phone' }))
    expect(await screen.findByText('Stored on the phone: 52.0 MB')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '3x' }))
    await user.click(screen.getByRole('button', { name: 'Start: stored file' }))

    await waitFor(() => expect(native.asked).toContain('play'))
    expect(native.asked).toEqual([
      ['store', 'https://audio.example/one.mp3'],
      ['setSpeed', { speed: 3 }],
      ['startCheck', 'Stored file'],
      ['setQueue', [{ id: 'stored', url: 'file:///stored.mp3', title: 'Stored file' }]],
      ['setSpeed', { speed: 3 }],
      'play',
    ])
    await user.click(screen.getByRole('button', { name: '0.5x' }))
    expect(native.asked.at(-1)).toEqual(['setSpeed', { speed: 0.5 }])
  })

  it('the stored file can be the second item of the locked hour', async () => {
    const { native, user } = await open()

    await user.click(screen.getByRole('button', { name: 'Store the first item on the phone' }))
    await user.click(await screen.findByLabelText('Use the stored file as the second item'))
    await user.click(screen.getByRole('button', { name: 'Start: an hour locked' }))

    await waitFor(() => expect(native.asked).toContain('play'))
    expect(native.asked).toContainEqual([
      'setQueue',
      [remote('first', 'one'), { id: 'stored', url: 'file:///stored.mp3', title: 'Stored file' }],
    ])
  })

  it('an item is chosen from the latest episodes, showing how long each is', async () => {
    const native = fakeNative()
    const user = userEvent.setup()
    const episode = { id: 'e1', title: 'A long talk', durationSeconds: 4800, enclosureUrl: 'https://audio.example/talk.mp3' }
    render(
      <AudioSpikeScreen
        native={native}
        observeEpisodes={(observer) => {
          observer.next([episode as Episode])
          return () => {}
        }}
      />,
    )

    const choices = screen.getByLabelText('First item: choose an episode')
    await user.selectOptions(choices, within(choices).getByRole('option', { name: 'A long talk (1 hr 20 min)' }))
    await user.click(screen.getByRole('button', { name: 'Start: play and lock at once' }))

    await waitFor(() => expect(native.asked).toContain('play'))
    expect(native.asked).toContainEqual([
      'setQueue',
      [{ id: 'first', url: 'https://audio.example/talk.mp3', title: 'A long talk' }],
    ])
  })

  it('the chosen items are there when the app is opened again', async () => {
    await open()
    render(<AudioSpikeScreen native={fakeNative()} observeEpisodes={null} />)

    expect(screen.getAllByLabelText('First item: address').at(-1)).toHaveValue('https://audio.example/one.mp3')
  })

  it('what native code was asked and refused is shown', async () => {
    const native = fakeNative()
    native.audio.play = () => Promise.reject(new Error('Not today'))
    const { user } = await open(native)

    await user.click(screen.getByRole('button', { name: 'Start: play and lock at once' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Not today')
  })
})

describe('the player', () => {
  it('shows what native code says is playing, its place and its error', async () => {
    const { native } = await open()

    native.report({ item: 'second', title: 'Two', status: 'playing', rate: 3, position: 65, duration: 130, error: 'item failed: gone' })

    expect(await screen.findByText('Two: playing at 3x, 1:05 of 2:10', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText('item failed: gone')).toBeInTheDocument()
  })
})

describe('the results', () => {
  const at = Date.now()
  const line = (seconds: number, what: string, details: object = {}) =>
    `${JSON.stringify({ at: at + seconds * 1000, run: 'r1', what, ...details })}\n`
  const playing = { item: 'first', rate: 3, status: 'playing', app: 'background', locked: true }
  const records =
    line(0, 'check', { label: 'An hour locked' }) +
    line(1, 'background') +
    line(1, 'status', { ...playing, position: 0 }) +
    line(11, 'tick', { ...playing, position: 30 }) +
    line(61, 'foreground') +
    line(62, 'item failed', { error: 'gone' })

  it('show what the native records and the timestamps say, and copy with both in full', async () => {
    const native = fakeNative()
    native.record(records)
    const { user } = await open(native)

    const results = await screen.findByRole('region', { name: 'Results' })
    await waitFor(() => expect(results).toHaveTextContent('Longest playback with the phone locked: 0:10'))
    expect(results).toHaveTextContent('first at 3x: measured 3x over 10 s')
    expect(results).toHaveTextContent('Errors: 1')
    expect(results).toHaveTextContent('JavaScript ran for')

    await user.click(within(results).getByRole('button', { name: 'Copy everything' }))
    expect(native.copied()).toContain('Longest playback with the phone locked: 0:10')
    expect(native.copied()).toContain(records)
    expect(native.copied()).toMatch(/^\d+ launch visible$/m)
    expect(native.copied()).toMatch(/^\d+ beat visible$/m)
  })

  it('warn when native records could not be written', async () => {
    const native = fakeNative()
    native.spike.readRecords = async () => ({ text: '', failures: 2, lastFailure: 'No space left' })
    await open(native)

    expect(await screen.findByText(/2 native records could not be written.*No space left/)).toBeInTheDocument()
  })

  it('are cleared only once the owner confirms', async () => {
    const native = fakeNative()
    native.record(records)
    const { user } = await open(native)
    const results = await screen.findByRole('region', { name: 'Results' })
    await waitFor(() => expect(results).toHaveTextContent('An hour locked'))

    await user.click(within(results).getByRole('button', { name: 'Clear results' }))
    expect(results).toHaveTextContent('An hour locked')
    await user.click(within(results).getByRole('button', { name: 'Clear them all' }))

    await waitFor(() => expect(results).not.toHaveTextContent('An hour locked'))
  })
})
