import { DynamoDBClient, type GetItemCommand, type GetItemCommandOutput } from '@aws-sdk/client-dynamodb'
import { expect, it, vi } from 'vitest'
import { adSkippingEligible } from '../data/adSkipping'
import { handler as eligible } from '../functions/ad-skipping-eligibility/handler'
import { fakeHttp, feedWithEpisodes, fixture } from '../test/fakes'
import { feedHandlers, firstListener as first, identityOf } from '../test/feedHandlers'
import { createRefreshFeedsHandler } from './refreshFeeds'

const second = '00000000-0000-4000-8000-000000000002'
const shared = 'https://feeds.example.com/show.xml'
const privateFeed = 'https://feeds.example.com/paid?token=fixture'

it('enables ad skipping only for the configured subject, even on the same show', async () => {
  const memberFeed = 'https://feeds.example.com/member?token=other-fixture'
  fakeHttp({ [shared]: feedWithEpisodes(1), [privateFeed]: fixture('show.xml'), [memberFeed]: fixture('show.xml') })
  const flow = feedHandlers()
  await flow.subscribeAndIngest(shared, first)
  await flow.subscribeAndIngest(memberFeed, first)
  await flow.subscribeAndIngest(shared, second)
  await flow.subscribeAndIngest(privateFeed, second)
  flow.data.takeWrites()

  vi.stubEnv('AD_SKIPPING_GATE_TABLE', 'fixture')
  const db: { send(command: GetItemCommand): Promise<GetItemCommandOutput> } = DynamoDBClient.prototype
  const read = vi.spyOn(db, 'send')
  try {
    const pilot = { identity: identityOf(first) }
    const forged = { identity: { ...identityOf(second), username: first }, arguments: { listenerId: first } }
    read.mockResolvedValue({ $metadata: {} })
    expect(await eligible(pilot)).toBe(false)
    read.mockResolvedValue({ $metadata: {}, Item: { owner: { S: first }, enabled: { BOOL: true } } })
    expect(await eligible(pilot)).toBe(true)
    expect(await eligible(forged)).toBe(false)
    read.mockRejectedValue(new Error('Private database details'))
    await expect(eligible(pilot)).rejects.toThrow(/^Eligibility unavailable$/)
    expect(await adSkippingEligible(first)).toBe(false)
    await expect(eligible({ identity: { sub: first, claims: { sub: second } } })).rejects.toThrow()
    read.mockResolvedValue({ $metadata: {}, Item: { owner: { S: first }, enabled: { BOOL: false } } })
    expect(await eligible(pilot)).toBe(false)
    expect(flow.data.takeWrites()).toEqual([])
  } finally {
    read.mockRestore()
    vi.unstubAllEnvs()
  }
})

it('never treats a foreign or empty manual refresh as permission to refresh any feed', async () => {
  fakeHttp({ [shared]: feedWithEpisodes(1), [privateFeed]: fixture('show.xml') })
  const flow = feedHandlers()
  const a = (await flow.subscribeAndIngest(shared, first)).podcastId!
  const b = (await flow.subscribeAndIngest(shared, second)).podcastId!
  const paid = (await flow.subscribeAndIngest(privateFeed, first)).podcastId!
  flow.data.takeWrites()

  const http = fakeHttp({ [shared]: { status: 503 }, [privateFeed]: { status: 503 } })
  await flow.refreshPodcast(paid, second)
  await flow.refreshPodcast(b, first)
  await flow.refreshPodcast('', second)
  expect(http.requested).toEqual([])
  expect(flow.data.takeWrites()).toEqual([])

  await flow.refreshPodcast(b, second)
  expect(http.requested).toEqual([shared])
  expect(flow.data.podcast(b)?.lastFetchError).toBe('unreachable')
  expect(flow.data.podcast(a)?.lastFetchError).toBeNull()
  expect(flow.data.podcast(paid)?.lastFetchError).toBeNull()

  fakeHttp({ [shared]: feedWithEpisodes(2).replace('Long Show', 'Renamed'), [privateFeed]: { status: 503 } })
  await flow.refreshAll()
  for (const [id, listenerId] of [[a, first], [b, second]]) {
    expect(flow.data.podcast(id)).toMatchObject({ title: 'Renamed', lastFetchError: null })
    expect(flow.data.episodesOf(id)).toMatchObject([{ listenerId, title: 'Episode 1' }, { listenerId, title: 'Episode 2' }])
  }
  expect(flow.data.podcast(paid)?.lastFetchError).toBe('unreachable')
})

it('ignores incomplete invocations instead of treating them as the hourly scheduler', async () => {
  fakeHttp({ [privateFeed]: fixture('show.xml') })
  const flow = feedHandlers()
  await flow.subscribeAndIngest(privateFeed)
  const refresh = createRefreshFeedsHandler({ store: flow.data.store, episodeLimit: 1 })
  const http = fakeHttp({ [privateFeed]: fixture('show.xml') })
  await refresh(null)
  await refresh({})
  await refresh({ identity: identityOf(second) })
  expect(http.requested).toEqual([])
})

it('returns no matches and makes no request for someone else’s archive', async () => {
  const http = fakeHttp({ [privateFeed]: feedWithEpisodes(3) })
  const flow = feedHandlers({ episodeLimit: 1 })
  const { podcastId } = await flow.subscribeAndIngest(privateFeed, second)
  expect(await flow.searchEpisodes(podcastId!, 'Episode', first)).toEqual({
    outcome: 'feedUnavailable', episodes: [], more: false,
  })
  expect(http.requested).toEqual([privateFeed])
  expect((await flow.searchEpisodes(podcastId!, 'Episode', second)).episodes).toHaveLength(3)
  expect(flow.data.episodesOf(podcastId!)).toHaveLength(1)
})

it('only keeps the older episode in the requesting library, even after a scheduled refresh', async () => {
  fakeHttp({ [shared]: feedWithEpisodes(3) })
  const flow = feedHandlers({ episodeLimit: 1 })
  const a = (await flow.subscribeAndIngest(shared, first)).podcastId!
  const b = (await flow.subscribeAndIngest(shared, second)).podcastId!
  const [older] = (await flow.searchEpisodes(b, 'Episode 1', second)).episodes
  const http = fakeHttp({ [shared]: feedWithEpisodes(3) })
  expect(await flow.keepEpisode(b, older.id, first)).toEqual({ outcome: 'notFound' })
  expect(await flow.keepEpisode(a, older.id, first)).toEqual({ outcome: 'notFound' })
  expect(http.requested).toEqual([])
  expect(flow.data.episodesOf(a)).toHaveLength(1)
  expect(flow.data.episodesOf(b)).toHaveLength(1)

  expect(await flow.keepEpisode(b, older.id, second)).toEqual({ outcome: 'kept' })
  expect(flow.data.episodesOf(a)).toHaveLength(1)
  expect(flow.data.episodesOf(b)).toContainEqual(expect.objectContaining({ id: older.id, listenerId: second }))
  fakeHttp({ [shared]: feedWithEpisodes(4) })
  await flow.refreshAll()
  expect(flow.data.episodesOf(a).map(e => e.title)).toEqual(['Episode 3', 'Episode 4'])
  expect(flow.data.episodesOf(b).map(e => e.title)).toEqual(['Episode 3', 'Episode 1', 'Episode 4'])
})

it('requires the listener to own both the episode and its podcast before fetching either file', async () => {
  const http = fakeHttp({
    [privateFeed]: fixture('show.xml'),
    'https://cdn.example.com/show/ep2-chapters.json': '{"chapters":[{"startTime":0},{"startTime":12}]}',
    'https://cdn.example.com/show/ep2.vtt': 'Members only.',
  })
  const flow = feedHandlers()
  const { podcastId } = await flow.subscribeAndIngest(privateFeed, second)
  const episode = flow.data.episodesOf(podcastId!).find(e => e.transcriptUrl)!
  const denied = async (listener: string) => {
    expect(await flow.transcript(episode.id, listener)).toEqual({ outcome: 'none', cues: [] })
    expect(await flow.publishedChapters(episode.id, listener)).toEqual({ outcome: 'none', chapters: [] })
  }
  await denied(first)
  expect(http.requested).toEqual([privateFeed])
  expect((await flow.transcript(episode.id, second)).outcome).toBe('found')
  expect((await flow.publishedChapters(episode.id, second)).outcome).toBe('found')
  await flow.data.store.updateEpisode({ ...episode, listenerId: first })
  await denied(first)
  await denied(second)
  expect(http.requested).toHaveLength(3)
})
