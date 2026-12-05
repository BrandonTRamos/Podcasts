import { describe, expect, it } from 'vitest'
import { withLocalCopy } from './localCopy'
import { isPreviewEpisode, isPreviewPodcast, previewEpisodeId, previewPodcastId } from './services'
import { PODCAST_PREVIEWS_REMEMBERED, withSessionMemory } from './sessionMemory'
import { FakeDevice, fakeDataApi } from './test/fakes'

const feedUrl = 'https://feeds.example.com/show.xml'

describe('synthetic preview ID helpers', () => {
  it('assigns deterministic preview IDs and identifies preview podcasts and episodes', () => {
    const podcastId = previewPodcastId(feedUrl)
    const episodeId = previewEpisodeId(feedUrl, 'ep-1')

    expect(podcastId).toBe(previewPodcastId(feedUrl))
    expect(episodeId).toBe(previewEpisodeId(feedUrl, 'ep-1'))
    expect(episodeId).not.toBe(previewEpisodeId(feedUrl, 'ep-2'))
    expect(isPreviewPodcast(podcastId)).toBe(true)
    expect(isPreviewPodcast('podcast-1')).toBe(false)
    expect(isPreviewEpisode({ podcastId })).toBe(true)
    expect(isPreviewEpisode({ podcastId: 'podcast-1' })).toBe(false)
    expect(isPreviewEpisode({ podcastId: 'podcast-1', preview: true })).toBe(true)
  })
})

describe('withSessionMemory podcast previews', () => {
  it('reuses a found preview in memory on repeat asks for the same feed URL (including normalised equivalents and concurrent asks)', async () => {
    const backend = fakeDataApi()
    backend.publishPreview(feedUrl, {
      title: 'The Example Show',
      author: 'Example Media',
      description: 'A show about examples.',
      episodes: [{ title: 'Episode 1', publishedAt: '2026-11-01T00:00:00.000Z', durationSeconds: 600 }],
    })
    backend.holdPreviews()
    const data = withSessionMemory(backend)

    const [first, concurrent] = await Promise.all([
      data.previewPodcast(feedUrl),
      data.previewPodcast(`  ${feedUrl}#section  `).finally(() => {}),
      Promise.resolve().then(() => backend.releasePreviews()),
    ])
    const third = await data.previewPodcast(feedUrl)

    expect(first.outcome).toBe('found')
    expect(concurrent).toEqual(first)
    expect(third).toEqual(first)
    expect(backend.previewAskedFor(feedUrl)).toBe(1)
  })

  it.each(['invalidUrl', 'unreachable', 'notAFeed'] as const)(
    'does not cache %s outcomes so retrying fetches fresh',
    async (outcome) => {
      const backend = fakeDataApi()
      backend.setPreviewOutcome(feedUrl, outcome)
      const data = withSessionMemory(backend)

      expect(await data.previewPodcast(feedUrl)).toEqual({ outcome })
      backend.publishPreview(feedUrl, { title: 'Recovered Show' })

      const retried = await data.previewPodcast(feedUrl)
      expect(retried).toMatchObject({ outcome: 'found', podcast: { title: 'Recovered Show' } })
      expect(backend.previewAskedFor(feedUrl)).toBe(2)
    },
  )

  it('does not cache rejected requests so retrying fetches fresh', async () => {
    const backend = fakeDataApi()
    backend.publishPreview(feedUrl, { title: 'Recovered Show' })
    backend.failNextRequest()
    const data = withSessionMemory(backend)

    await expect(data.previewPodcast(feedUrl)).rejects.toThrow()
    const retried = await data.previewPodcast(feedUrl)

    expect(retried).toMatchObject({ outcome: 'found', podcast: { title: 'Recovered Show' } })
    expect(backend.previewAskedFor(feedUrl)).toBe(2)
  })

  it('remembers the last 20 found previews (LRU) and does not evict them on failed asks', async () => {
    const backend = fakeDataApi()
    const urls = Array.from({ length: PODCAST_PREVIEWS_REMEMBERED + 2 }, (_, i) => `https://feeds.example.com/show-${i}.xml`)
    for (const [i, url] of urls.entries()) backend.publishPreview(url, { title: `Show ${i}` })
    const brokenUrl = 'https://feeds.example.com/broken.xml'
    backend.setPreviewOutcome(brokenUrl, 'unreachable')
    const data = withSessionMemory(backend)

    // Load 0..19, touch 0 so 1 becomes least recently used.
    for (const url of urls.slice(0, PODCAST_PREVIEWS_REMEMBERED)) await data.previewPodcast(url)
    await data.previewPodcast(urls[0])

    // A non-found ask does not evict anything from the 20 remembered previews.
    expect(await data.previewPodcast(brokenUrl)).toEqual({ outcome: 'unreachable' })
    await data.previewPodcast(urls[1])
    expect(backend.previewAskedFor(urls[1])).toBe(1)

    // Touch 1 (now most recent), making 2 least recently used; then loading #20 evicts 2.
    await data.previewPodcast(urls[PODCAST_PREVIEWS_REMEMBERED])
    for (const index of [0, 1, 3, PODCAST_PREVIEWS_REMEMBERED - 1, PODCAST_PREVIEWS_REMEMBERED]) {
      await data.previewPodcast(urls[index])
      expect(backend.previewAskedFor(urls[index])).toBe(1)
    }
    await data.previewPodcast(urls[2])
    expect(backend.previewAskedFor(urls[2])).toBe(2)
  })

  it('writes nothing to DeviceStorage and forgets cached previews in a new session', async () => {
    const backend = fakeDataApi()
    const device = new FakeDevice()
    backend.publishPreview(feedUrl, {
      title: 'Ephemeral Show',
      description: 'Never stored on disk.',
      episodes: [{ title: 'Episode 1', publishedAt: '2026-11-01T00:00:00.000Z', durationSeconds: 120, showNotes: 'Secret notes' }],
    })

    const firstSession = withSessionMemory(withLocalCopy(backend, device))
    expect((await firstSession.previewPodcast(feedUrl)).outcome).toBe('found')
    expect(device.storage.keys()).toEqual([])
    expect(backend.previewAskedFor(feedUrl)).toBe(1)

    // Signing out discards the session's withSessionMemory wrapper; a new session fetches fresh.
    const nextSession = withSessionMemory(withLocalCopy(backend, device))
    expect((await nextSession.previewPodcast(feedUrl)).outcome).toBe('found')
    expect(backend.previewAskedFor(feedUrl)).toBe(2)
    expect(device.storage.keys()).toEqual([])
  })
})
