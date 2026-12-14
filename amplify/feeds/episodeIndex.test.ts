import { beforeEach, expect, it, vi } from 'vitest'
import { createTranscriptHandler } from '../episodeFiles/transcript'
import { fakeHttp, feedWithEpisodes } from '../test/fakes'
import { feedHandlers, firstListener, identityOf } from '../test/feedHandlers'
import { amplifyFeedStore } from './amplifyFeedStore'

const Episode = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), create: vi.fn() }))
vi.mock('@aws-amplify/backend/function/runtime', () => ({ getAmplifyDataClientConfig: async () => ({}) }))
vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }))
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({ models: { Episode } }) }))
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
