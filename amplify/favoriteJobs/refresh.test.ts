import { expect, test, vi } from 'vitest'
import { createRefreshFeedsHandler } from '../feeds/refreshFeeds'
import { feedHandlers, firstListener, identityOf } from '../test/feedHandlers'
import { fakeHttp, fixture } from '../test/fakes'
import { calendarFor, candidates } from './refresh'
import { releaseOf } from './source'
import { digest } from './publicFeed'

const old = 'a'.repeat(64)
const fresh = 'b'.repeat(64)
const other = 'c'.repeat(64)
const previous = { at: 2_000, through: 1_500, since: { [old]: 1_000 } }
const favorite = (id: string, listenerId = firstListener, favoriteOrder: number | null = 0) =>
  ({ id, listenerId, favoriteOrder })

test('a manual refresh preserves other activation times and does not move the hourly cursor', () => {
  const next = calendarFor(previous, [favorite(fresh)], firstListener, false, 3000)
  expect(next).toEqual({ ...previous, since: { [old]: 1000, [fresh]: 2000 } })
  const all = calendarFor(next, [favorite(other, 'someone-else'), favorite(old, firstListener, null), favorite(fresh)], firstListener, true, 4000)
  expect(all).toEqual({ at: 4000, through: 1500, since: { [fresh]: 2000 } })
  expect(calendarFor(all, [favorite(old)], firstListener, true, 5000).since[old]).toBe(4000)
})

test('the window excludes archives, nonfavorites, future or undated releases and mismatched episode IDs', () => {
  const item = (podcastId: string, at: number, n: number) => ({
    podcastId, id: podcastId + ':' + String(n).padStart(32, '0'), publishedAt: new Date(at).toISOString(),
  })
  const valid = item(old, 1000, 0)
  const releases = [valid, valid, item(old, 999, 1), item(fresh, 1999, 2), item(fresh, 2000, 3),
    item(old, 3001, 4), item(other, 2000, 5), { ...valid, publishedAt: 'unknown' }, { ...valid, podcastId: fresh }]
  const since = { [old]: 1000, [fresh]: 2000 }
  expect([...candidates(releases, since, 3000).keys()]).toEqual([old, fresh])
  expect(candidates(releases, since, 3000, old)).toEqual(new Map([[old, new Map([[valid.id, valid.publishedAt]])]]))
})

test('job state includes only references and digests', () => {
  const row = { show: old, episode: 'sample', published: 'date', feedHash: digest('feed'), enclosureHash: digest('file') }
  expect(releaseOf({ ...row, feed: 'secret', showTitle: 'secret', episodeTitle: 'secret', enclosure: 'secret' })).toEqual(row)
})

test('only real refresh paths dispatch, including an unchanged feed and immediate manual writes', async () => {
  const url = 'https://example.test/feed'
  const flow = feedHandlers()
  fakeHttp({ [url]: fixture('show.xml') })
  const id = (await flow.subscribeAndIngest(url)).podcastId!
  await flow.data.store.updatePodcast(id, { favoriteOrder: 0 })
  const after = vi.fn(async () => {})
  const refresh = createRefreshFeedsHandler({ store: flow.data.store, episodeLimit: 2, afterRefresh: after })
  await refresh({ identity: identityOf('00000000-0000-4000-8000-000000000002'), arguments: { podcastId: id } })
  await refresh({ source: 'tincan.hourly', identity: identityOf(firstListener) })
  expect(after).not.toHaveBeenCalled()
  fakeHttp({ [url]: { body: fixture('show.xml'), headers: { ETag: '"same"' } } })
  await refresh({ identity: identityOf(firstListener), arguments: { podcastId: id } })
  expect(after).toHaveBeenLastCalledWith([expect.objectContaining({ id })], expect.arrayContaining([expect.objectContaining({ podcastId: id })]), false)
  await refresh({ source: 'tincan.hourly' })
  expect(after).toHaveBeenLastCalledWith([expect.objectContaining({ id })], [], true)
})

test('worker errors cannot poison the ordinary feed or include sensitive details', async () => {
  const url = 'https://example.test/feed'
  const flow = feedHandlers()
  fakeHttp({ [url]: fixture('show.xml') })
  const id = (await flow.subscribeAndIngest(url)).podcastId!
  const refresh = createRefreshFeedsHandler({ store: flow.data.store, episodeLimit: 2, afterRefresh: async () => { throw new Error('sensitive') } })
  await expect(refresh({ source: 'tincan.hourly' })).rejects.toThrow('Favorite preparation unavailable')
  expect(flow.data.podcast(id)?.lastFetchError).toBeNull()
})
