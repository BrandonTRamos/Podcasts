import { beforeEach, expect, it, vi } from 'vitest'
import { createTranscriptHandler } from '../episodeFiles/transcript'
import { fakeHttp, feedWithEpisodes } from '../test/fakes'
import { feedHandlers, firstListener, identityOf } from '../test/feedHandlers'
import { amplifyFeedStore } from './amplifyFeedStore'

const graphql = vi.hoisted(() => vi.fn())
const Episode = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), create: vi.fn() }))
vi.mock('@aws-amplify/backend/function/runtime', () => ({ getAmplifyDataClientConfig: async () => ({}) }))
vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }))
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({ models: { Episode }, graphql }) }))
beforeEach(() => vi.resetAllMocks())

it('a denied transcript request never changes the episode, even if it predates the Latest index', async () => {
  const store = await amplifyFeedStore()
  Episode.get.mockResolvedValue({ data: { id: 'legacy', listenerId: firstListener, podcastId: 'show' } })
  Episode.update.mockResolvedValue({ data: {} })
  const transcript = createTranscriptHandler({ store })
  const identity = identityOf('00000000-0000-4000-8000-000000000002')
  expect(await transcript({ identity, arguments: { episodeId: 'legacy' } })).toEqual({ outcome: 'none', cues: [] })
  expect(Episode.update).not.toHaveBeenCalled()
})

it('publishes both new and changed episodes to the refreshing listener’s Latest partition', async () => {
  const feed = 'https://feeds.example.com/show.xml'
  const flow = feedHandlers()
  fakeHttp({ [feed]: feedWithEpisodes(1) })
  const { podcastId } = await flow.subscribeAndIngest(feed)
  const [existing] = flow.data.episodesOf(podcastId!)
  const { getEpisode, createEpisode, updateEpisode } = await amplifyFeedStore()
  Object.assign(flow.data.store, { getEpisode, createEpisode, updateEpisode })
  Episode.get.mockImplementation(async ({ id }) => ({ data: id === existing.id ? existing : null }))
  Episode.create.mockResolvedValue({ data: {} })
  Episode.update.mockResolvedValue({ data: {} })

  fakeHttp({ [feed]: feedWithEpisodes(2).replace('Episode 1', 'Revised') })
  await flow.refreshPodcast(podcastId!)
  expect(Episode.create).toHaveBeenCalledWith(expect.objectContaining({
    listenerId: firstListener, listing: firstListener, title: 'Episode 2',
  }))
  expect(Episode.update).toHaveBeenCalledWith(expect.objectContaining({
    listenerId: firstListener, listing: firstListener, title: 'Revised',
  }))
})

it('compares a hundred unchanged releases in twenty bounded requests and writes only edits', async () => {
  const url = 'https://example.org/catalog.xml'
  const flow = feedHandlers()
  const feed = feedWithEpisodes(100)
  fakeHttp({ [url]: feed })
  const { podcastId } = await flow.subscribeAndIngest(url)
  const existing = new Map(flow.data.episodesOf(podcastId!).map(episode => [episode.id, episode]))
  expect(existing.size).toBe(100)
  flow.data.takeWrites()
  const production = await amplifyFeedStore()
  flow.data.store.getEpisodes = production.getEpisodes
  graphql.mockImplementation(async ({ query, variables }: { query: string; variables: Record<string, string> }) => {
    const rows = Object.values(variables)
    expect(rows).toHaveLength(5)
    const data = Object.fromEntries(rows.map((id, i) => {
      expect(query).toContain(`row${i}: getEpisode(id: $id${i})`)
      expect(query).not.toContain(id)
      return [`row${i}`, existing.get(id) ?? null]
    }))
    return { data }
  })
  await flow.refreshPodcast(podcastId!)
  expect(graphql).toHaveBeenCalledTimes(20)
  expect(flow.data.takeWrites().filter(write => write.includes('Episode'))).toEqual([])
  fakeHttp({ [url]: feed.replace('Episode 35', 'Edited episode') })
  await flow.refreshPodcast(podcastId!)
  const updated = flow.data.episodesOf(podcastId!).find(episode => episode.title === 'Edited episode')!
  expect(flow.data.takeWrites().filter(write => write.includes('Episode'))).toEqual([`updateEpisode ${updated.id}`])
})

it('distinguishes a missing record from a partial, misordered or failed group lookup', async () => {
  const { getEpisodes } = await amplifyFeedStore()
  const ids = ['one', 'two']
  graphql.mockResolvedValueOnce({ data: { row0: null, row1: null } })
  await expect(getEpisodes!(ids)).resolves.toEqual([null, null])
  graphql.mockRejectedValueOnce({
    data: { row0: { chaptersUrl: 'https://private.example/?token=secret' } },
    errors: [{ message: 'First failed read' }, { message: 'Second failed read' }],
  })
  await expect(getEpisodes!(ids)).rejects.toThrow(/^First failed read; Second failed read$/)
  for (const result of [
    { data: { row0: null } },
    { data: { row0: { id: 'two' }, row1: null } },
    { data: { row0: null, row1: null }, errors: [{ message: 'failed read' }] },
  ]) {
    graphql.mockResolvedValueOnce(result)
    await expect(getEpisodes!(ids)).rejects.toThrow()
  }
})
