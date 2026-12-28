import { beforeEach, expect, it, vi } from 'vitest'
import type { NativeAudioState } from './audio'
import { capacitorAudio } from './capacitorAudio'

const plugin = vi.hoisted(() => ({ addListener: vi.fn(), getState: vi.fn() }))
vi.mock('@capacitor/core', () => ({ registerPlugin: () => plugin }))

const counters = { selection: 1, command: 'a', finishedOrTaken: 1, bookChanges: 0, sequenceSeeks: 0, queued: 2 }
const episode = { id: 'one', title: 'Title', podcastId: 'show', podcastTitle: 'Show', enclosureUrl: 'https://example.test/one', artworkUrl: null, durationSeconds: 120 }
const chapters = Array.from({ length: 100 }, (_, start) => ({ start, title: 'Chapter ' + start }))
const media = { ...counters, mediaKey: 'first', loaded: { episode, chapters, position: 0, status: 'playing' as const, undoSkip: 'break' } }
const tick = {
  ...counters, mediaKey: 'first', command: 'b', queued: 1, sequenceSeeks: 2,
  playback: { position: 10.1993, status: 'playing' as const, duration: 121, sequenceNext: null },
}

beforeEach(() => vi.resetAllMocks())

function holdReading() {
  let resolve!: (result: typeof media) => void
  const promise = new Promise<typeof media>(done => { resolve = done })
  return { resolve, promise }
}

function listen() {
  let send!: (event: unknown) => void
  const remove = vi.fn()
  plugin.addListener.mockImplementation(async (_name, next: typeof send) => {
    send = next
    return { remove }
  })
  const states: NativeAudioState[] = []
  const stop = capacitorAudio().onState(state => states.push(state))
  return { send, states, stop, remove }
}

it('reuses only the named media, preserving precise position, commands, counters and disappearing fields', () => {
  const { send, states, stop } = listen()
  send(media)
  send(tick)
  expect(states[1]).toEqual({
    ...counters, command: 'b', queued: 1, sequenceSeeks: 2,
    loaded: { ...tick.playback, episode, chapters },
  })
  expect(states[1].loaded?.chapters).toBe(chapters)
  expect(states[1].loaded?.undoSkip).toBeUndefined()
  const book = { id: 'one', title: 'Book', author: 'Author', duration: 90, format: 'M4B', edition: '', supported: true }
  send({ ...counters, mediaKey: 'another', loaded: { book, position: 0, status: 'playing' } })
  send({ ...counters, mediaKey: 'another', bookChanges: 1, playback: { status: 'paused', position: 12, bookFinished: false } })
  expect(states[3]).toEqual({ ...counters, bookChanges: 1, loaded: { book, status: 'paused', position: 12, bookFinished: false } })
  expect(plugin.getState).not.toHaveBeenCalled()
  stop()
})

it('joins a surviving player once even if the page missed the first hundred chapter titles', async () => {
  const { send, states, stop } = listen()
  const read = holdReading()
  plugin.getState.mockReturnValue(read.promise)
  send(tick)
  send({ ...tick, playback: { status: 'paused', position: 20 } })
  expect(plugin.getState).toHaveBeenCalledTimes(1)
  expect(states).toEqual([])
  read.resolve(media)
  await read.promise
  send(tick)
  expect(states[0].loaded).toEqual({ episode, chapters, position: 20, status: 'paused' })
  expect(states[1].loaded?.position).toBe(tick.playback.position)
  expect(states[1].loaded?.chapters).toBe(chapters)
  stop()
})

it('a late read cannot overwrite changed chapters, a stopped player or a disconnected page', async () => {
  for (const replacement of [null, counters, { ...media, mediaKey: 'new', loaded: { ...media.loaded, chapters: [] } }]) {
    const { send, states, stop, remove } = listen()
    const read = holdReading()
    plugin.getState.mockReturnValue(read.promise)
    send(tick)
    if (replacement) send(replacement)
    else stop()
    read.resolve(media)
    await read.promise
    expect(states).toEqual(replacement ? [replacement] : [])
    if (replacement) stop()
    await Promise.resolve()
    expect(remove).toHaveBeenCalledOnce()
  }
})
