import { afterEach, expect, it, vi } from 'vitest'
import { fakeHttp, feedWithEpisodes } from '../test/fakes'
import { feedHandlers, firstListener } from '../test/feedHandlers'

const secondListener = '00000000-0000-4000-8000-000000000002'
const feed = 'https://feeds.example.com/show'
const early = '2026-11-14T08:00:00.000Z'
const late = '2026-11-14T09:00:00.000Z'

async function sharedShow() {
  fakeHttp({ [feed]: feedWithEpisodes(2) })
  const api = feedHandlers()
  async function follow(listener: string) {
    const { podcastId } = await api.subscribeAndIngest(feed, listener)
    const [episode] = api.data.episodesOf(podcastId!)
    return { episodeId: episode.id, podcastId: episode.podcastId }
  }
  return { ...api, first: await follow(firstListener), second: await follow(secondListener) }
}

afterEach(() => vi.restoreAllMocks())

it('starts each listener unplayed at zero and keeps separate queue places for the same episode', async () => {
  const { saveEpisodeState, first, second } = await sharedShow()
  await expect(saveEpisodeState({ ...first, queueOrder: 2, changedAt: late })).resolves.toMatchObject({
    id: first.episodeId, positionSeconds: 0, played: false, queueOrder: 2,
  })
  await expect(saveEpisodeState({ ...second, positionSeconds: 50, addedAt: early, queueOrder: 1, changedAt: early }, secondListener))
    .resolves.toMatchObject({ id: second.episodeId, positionSeconds: 50, played: false, queueOrder: 1, addedAt: early })
})

it('rejects foreign, mixed, missing and unsubscribed targets before the first save', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { saveEpisodeState, unsubscribe, subscribeAndIngest, data, first, second } = await sharedShow()
  const another = 'https://feeds.example.com/another'
  fakeHttp({ [another]: feedWithEpisodes(1) })
  const { podcastId } = await subscribeAndIngest(another)
  for (const target of [second, { ...first, podcastId: podcastId! }, { ...first, episodeId: second.episodeId }, { ...first, podcastId: second.podcastId },
    { ...first, episodeId: 'missing' }]) {
    await expect(saveEpisodeState({ ...target, changedAt: early })).rejects.toThrow('Episode unavailable')
  }
  await unsubscribe(first.podcastId)
  await expect(saveEpisodeState({ ...first, changedAt: early })).rejects.toThrow('Episode unavailable')
  expect(data.episodeStates()).toEqual([])
})

it('keeps a newer rewind over delayed offline saves, including one racing the first insert', async () => {
  const { saveEpisodeState, first, second } = await sharedShow()
  const start = { ...first, positionSeconds: 300, queueOrder: 1, addedAt: early, changedAt: early }
  const rewind = { ...first, positionSeconds: 15, changedAt: late }
  await Promise.all([saveEpisodeState(start), saveEpisodeState(rewind)])
  await saveEpisodeState({ ...second, played: true, changedAt: early }, secondListener)
  await expect(saveEpisodeState({ ...start, played: true, queueOrder: null })).resolves.toMatchObject({
    positionSeconds: 15, played: false, queueOrder: 1, addedAt: early, changedAt: late,
  })
  await expect(saveEpisodeState({ ...first, changedAt: late, queueOrder: null, addedAt: null })).resolves.toMatchObject({
    positionSeconds: 15, played: false, queueOrder: null, addedAt: null,
  })
  await expect(saveEpisodeState({ ...second, changedAt: early, positionSeconds: 70 }, secondListener)).resolves.toMatchObject({
    played: true, positionSeconds: 70,
  })
})

it('never adopts or discloses a conflicting unowned, foreign or mismatched state', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { saveEpisodeState, data, first, second } = await sharedShow()
  for (const fields of [{}, { listenerId: secondListener }, { listenerId: firstListener, podcastId: second.podcastId }]) {
    data.seedEpisodeState({ id: first.episodeId, podcastId: first.podcastId, changedAt: late, positionSeconds: 77, ...fields })
    const before = data.episodeStates()
    for (const changedAt of [early, late]) {
      await expect(saveEpisodeState({ ...first, changedAt, positionSeconds: 2 })).rejects.toThrow('Listening state unavailable')
      expect(data.episodeStates()).toEqual(before)
    }
  }
})

it('compares device instants even when an offline change has a different UTC offset', async () => {
  const { saveEpisodeState, first } = await sharedShow()
  await saveEpisodeState({ ...first, changedAt: late, positionSeconds: 15 })
  await expect(saveEpisodeState({ ...first, changedAt: '2026-11-14T10:00:00+02:00', positionSeconds: 300 }))
    .resolves.toMatchObject({ positionSeconds: 15 })
})

it('does not leave a queue entry when a first save lands after unsubscribe has completed both sweeps', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { saveEpisodeState, unsubscribe, data, first, second } = await sharedShow()
  await saveEpisodeState({ ...second, changedAt: early, queueOrder: 2 }, secondListener)
  const before = data.episodeStates()
  const insert = data.store.createEpisodeState
  vi.spyOn(data.store, 'createEpisodeState').mockImplementationOnce(async (state) => {
    await unsubscribe(first.podcastId)
    return insert(state)
  })
  await expect(saveEpisodeState({ ...first, changedAt: late, queueOrder: 1 })).rejects.toThrow('Episode unavailable')
  expect(data.episodeStates()).toEqual(before)
})

it('keeps a show boundary independently of episode history and other subscriptions to the same feed', async () => {
  const { saveSequence, saveEpisodeState, first, second } = await sharedShow()
  const boundary = { ...first, position: 310, state: 'caughtUp' as const, changedAt: early }
  await saveSequence(boundary)
  await saveEpisodeState({ ...first, positionSeconds: 60, changedAt: late })
  await saveSequence({ ...boundary, ...second, state: 'playing' }, secondListener)
  await expect(saveSequence(boundary)).resolves.toEqual(boundary)
})

it('returns the winning rewind, replacement or clear on a stale save or retry, even across episodes', async () => {
  const { saveSequence, data, first } = await sharedShow()
  const old = { ...first, state: 'playing' as const, position: 300, changedAt: early }
  const rewind = { ...old, position: 15, changedAt: '2026-11-14T10:20:00+02:00' }
  await Promise.all([saveSequence(rewind), saveSequence(old)])
  await expect(saveSequence(old)).resolves.toMatchObject({ position: 15, changedAt: '2026-11-14T08:20:00.000Z' })
  const replacement = { ...old, episodeId: data.episodesOf(first.podcastId)[1].id, changedAt: late }
  await saveSequence(replacement)
  await expect(saveSequence(rewind)).resolves.toEqual(replacement)
  const clear = { ...replacement, state: 'cleared' as const, changedAt: '2026-11-14T09:00:00.001Z' }
  await saveSequence(clear)
  await expect(saveSequence(replacement)).resolves.toEqual(clear)
  await expect(saveSequence(clear)).resolves.toEqual(clear)
})

it('refuses foreign, mixed, missing and unsubscribed sequence targets without disclosing a winner', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { saveSequence, first, second, subscribeAndIngest, unsubscribe } = await sharedShow()
  const another = 'https://feeds.example.com/another'
  fakeHttp({ [another]: feedWithEpisodes(1) })
  const { podcastId } = await subscribeAndIngest(another)
  const clear = { ...first, state: 'cleared' as const, position: 90, changedAt: early }
  await saveSequence({ ...clear, ...second, changedAt: late }, secondListener)
  for (const target of [second, { podcastId: podcastId! }, { episodeId: second.episodeId },
    { podcastId: second.podcastId }, { episodeId: 'missing' }]) {
    await expect(saveSequence({ ...clear, ...target })).rejects.toThrow('Episode unavailable')
  }
  await unsubscribe(first.podcastId)
  await expect(saveSequence(clear)).rejects.toThrow('Episode unavailable')
})

it('rejects checkpoints from before a re-follow, including one racing the conditional write', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { data, first, saveSequence, unsubscribe, subscribeAndIngest } = await sharedShow()
  const change = { ...first, state: 'playing' as const, position: 15, changedAt: late,
    sourceRequestId: (await data.store.getPodcast(first.podcastId))!.sourceRequestId }
  const write = data.store.saveSequence
  vi.spyOn(data.store, 'saveSequence').mockImplementationOnce(async (...args) => {
    await unsubscribe(first.podcastId)
    expect((await subscribeAndIngest(feed)).podcastId).toBe(first.podcastId)
    return write(...args)
  })
  await expect(saveSequence(change)).rejects.toThrow('Sequence unavailable')
  await expect(saveSequence(change)).rejects.toThrow('Episode unavailable')
  expect((await data.store.getPodcast(first.podcastId))?.sequence).toBeUndefined()
})
