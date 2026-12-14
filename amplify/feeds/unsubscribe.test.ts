import { afterEach, describe, expect, it, vi } from 'vitest'
import { feedWithEpisodes, fakeHttp, fixture } from '../test/fakes'
import { feedHandlers, firstListener } from '../test/feedHandlers'

const feedUrl = 'https://feeds.example.com/show.xml'
const otherUrl = 'https://feeds.example.com/other.xml'

/** Two podcasts in the library, each with episodes, some of them started or queued. */
async function libraryOfTwo() {
  fakeHttp({ [feedUrl]: fixture('show.xml'), [otherUrl]: feedWithEpisodes(3) })
  const flow = feedHandlers()
  const { podcastId } = await flow.subscribeAndIngest(feedUrl)
  const { podcastId: otherId } = await flow.subscribeAndIngest(otherUrl)
  const [episode] = flow.data.episodesOf(podcastId!)
  const [otherEpisode] = flow.data.episodesOf(otherId!)
  flow.data.seedEpisodeState({ listenerId: firstListener, id: episode.id, podcastId: podcastId!, queueOrder: 1 })
  flow.data.seedEpisodeState({ listenerId: firstListener, id: otherEpisode.id, podcastId: otherId!, queueOrder: 2 })
  return { ...flow, podcastId: podcastId!, otherId: otherId!, episode, otherEpisode }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the unsubscribe mutation', () => {
  it('treats a foreign subscription as absent, even for a listener following the same feed', async () => {
    const { data, unsubscribe, subscribeAndIngest, podcastId } = await libraryOfTwo()
    const second = '00000000-0000-4000-8000-000000000002'
    const other = await subscribeAndIngest(feedUrl, second)
    const episodes = data.episodesOf(podcastId)
    const states = data.episodeStates()
    expect(await unsubscribe(podcastId, second)).toBe(true)
    expect(data.podcast(podcastId)).toBeDefined()
    expect(data.episodesOf(podcastId)).toEqual(episodes)
    expect(data.episodeStates()).toEqual(states)
    expect(await unsubscribe(other.podcastId!, second)).toBe(true)
    expect(await unsubscribe(other.podcastId!, second)).toBe(true)
    expect(data.podcast(other.podcastId!)).toBeUndefined()
    expect(data.episodesOf(podcastId)).toEqual(episodes)
    expect(data.episodeStates()).toEqual(states)
  })

  it('skips unowned and foreign children even if they name the removed podcast', async () => {
    const { data, unsubscribe, podcastId, episode } = await libraryOfTwo()
    const second = '00000000-0000-4000-8000-000000000002'
    for (const [id, listenerId] of [['legacy', ''], ['foreign', second]]) {
      await data.store.createEpisode({ ...episode, id, listenerId })
      data.seedEpisodeState({ id, podcastId, listenerId, queueOrder: 1 })
    }
    await unsubscribe(podcastId)
    expect(data.episodesOf(podcastId).map(({ id }) => id)).toEqual(['legacy', 'foreign'])
    expect(data.episodeStates().filter((s) => s.podcastId === podcastId).map(({ id }) => id)).toEqual(['legacy', 'foreign'])
  })

  it('removes the podcast, its episodes and their listening state, queue places included', async () => {
    const { data, unsubscribe, podcastId } = await libraryOfTwo()
    expect(data.episodesOf(podcastId)).toHaveLength(2)

    expect(await unsubscribe(podcastId)).toBe(true)

    expect(data.podcast(podcastId)).toBeUndefined()
    expect(data.episodesOf(podcastId)).toEqual([])
    expect(data.episodeStates().filter((state) => state.podcastId === podcastId)).toEqual([])
  })

  it('leaves other podcasts, their episodes and listening state alone', async () => {
    const { data, unsubscribe, podcastId, otherId, otherEpisode } = await libraryOfTwo()

    await unsubscribe(podcastId)

    expect(data.podcasts().map((podcast) => podcast.id)).toEqual([otherId])
    expect(data.episodesOf(otherId)).toHaveLength(3)
    expect(data.episodeStates()).toMatchObject([{ listenerId: firstListener, id: otherEpisode.id, podcastId: otherId, queueOrder: 2 }])
  })

  it('removes episodes nobody has listened to, and podcasts with no episodes', async () => {
    fakeHttp({ [feedUrl]: feedWithEpisodes(250) })
    const { data, subscribeAndIngest, unsubscribe } = feedHandlers()
    const { podcastId } = await subscribeAndIngest(feedUrl)
    expect(data.episodesOf(podcastId!)).toHaveLength(100)

    await unsubscribe(podcastId!)

    expect(data.podcasts()).toEqual([])
    expect(data.episodesOf(podcastId!)).toEqual([])
  })

  it('lets the feed be subscribed to again afterwards', async () => {
    const { data, subscribe, unsubscribe, podcastId } = await libraryOfTwo()

    await unsubscribe(podcastId)

    expect(await subscribe(feedUrl)).toMatchObject({ outcome: 'pending' })
    expect(data.podcasts()).toHaveLength(1)
  })

  it('succeeds for a podcast already removed, as when another device got there first', async () => {
    const { data, unsubscribe, podcastId } = await libraryOfTwo()
    await unsubscribe(podcastId)

    expect(await unsubscribe(podcastId)).toBe(true)
    expect(data.podcasts()).toHaveLength(1)
  })

  it('also removes listening state saved while it ran, as by another device still playing an episode', async () => {
    const { data, unsubscribe, podcastId, episode } = await libraryOfTwo()
    data.whenDeleting(podcastId, () => data.seedEpisodeState({ listenerId: firstListener, id: episode.id, podcastId }))

    await unsubscribe(podcastId)

    expect(data.episodeStates().filter((state) => state.podcastId === podcastId)).toEqual([])
  })

  it('reports success once the podcast is gone, even if clearing up after it fails', async () => {
    const { data, unsubscribe, podcastId, episode } = await libraryOfTwo()
    data.whenDeleting(podcastId, () => {
      data.seedEpisodeState({ listenerId: firstListener, id: episode.id, podcastId })
      data.failNextDelete(episode.id)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await unsubscribe(podcastId)).toBe(true)
    expect(data.podcast(podcastId)).toBeUndefined()
  })

  it.each([
    ['a missing', undefined],
    ['an empty', ''],
    ['a blank', '   '],
  ])('refuses %s podcast ID before listing or deleting anything', async (_case, podcastId) => {
    const { data, unsubscribe } = await libraryOfTwo()
    const before = { podcasts: data.podcasts(), states: data.episodeStates() }
    const touched = (['listEpisodeIds', 'listEpisodeStateIds', 'deleteEpisode', 'deleteEpisodeState', 'deletePodcast'] as const).map(
      (method) => vi.spyOn(data.store, method),
    )
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(unsubscribe(podcastId as unknown as string)).rejects.toThrow('podcast ID')

    touched.forEach((spy) => expect(spy).not.toHaveBeenCalled())
    expect(data.podcasts()).toEqual(before.podcasts)
    expect(data.episodeStates()).toEqual(before.states)
    before.podcasts.forEach((podcast) => expect(data.episodesOf(podcast.id).length).toBeGreaterThan(0))
  })

  it('keeps the podcast in the library if it fails part-way, so trying again finishes the job', async () => {
    const { data, unsubscribe, podcastId } = await libraryOfTwo()
    const [, secondEpisode] = data.episodesOf(podcastId)
    data.failNextDelete(secondEpisode.id)

    await expect(unsubscribe(podcastId)).rejects.toThrow()
    expect(data.podcast(podcastId)).toBeDefined()

    await unsubscribe(podcastId)
    expect(data.podcast(podcastId)).toBeUndefined()
    expect(data.episodesOf(podcastId)).toEqual([])
  })
})
