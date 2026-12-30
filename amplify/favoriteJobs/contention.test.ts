import type { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'
import { expect, test, vi } from 'vitest'
import { createRefreshFeedsHandler } from '../feeds/refreshFeeds'
import { feedHandlers, firstListener, identityOf } from '../test/feedHandlers'
import { fakeHttp, fixture } from '../test/fakes'
import { FavoriteQueue, type Control } from './queue'
import { createFavoriteRefresh } from './refresh'

const now = 5_000_000_000
const show = (n: number) => n.toString(16).padStart(64, '0')
const favorite = (id: string, favoriteOrder: number | null = 0) => ({ id, listenerId: firstListener, favoriteOrder })

/** The jobs table's control row: consistent reads and updates conditional on its revision. */
function controlTable(since: Record<string, number>) {
  let revision = 1
  let state: Control = { mode: 'active', phase: 'idle', instance: 'host', generation: 0, calendar: { at: now - 1000, through: now - 1000, since } }
  const table = {
    writes: 0,
    conflicts: 0,
    /** Changes the row as another run would, just before a write lands. */
    beforeWrite: () => {},
    touch: () => { revision++ },
    state: () => state,
  }
  const send = async ({ constructor: { name }, input }: { constructor: { name: string }, input: Record<string, never> }) => {
    await Promise.resolve()
    if (name === 'GetItemCommand') return { Item: marshall({ state, revision }, { removeUndefinedValues: true }) }
    if (name === 'QueryCommand') return { Items: [] }
    if (name !== 'UpdateItemCommand') throw new Error('Unexpected ' + name)
    table.beforeWrite()
    const values = unmarshall(input.ExpressionAttributeValues)
    if (values[':old'] !== revision) {
      table.conflicts++
      throw Object.assign(new Error('conflict'), { name: 'ConditionalCheckFailedException' })
    }
    table.writes++
    revision = values[':rev'] as number
    state = values[':next'] as Control
    return {}
  }
  return { table, db: { send } as unknown as DynamoDBClient }
}

function refresher(db: DynamoDBClient) {
  const config = { jobs: 'jobs', index: 'date', instance: 'host', episodes: 'e', podcasts: 'p', recordings: 'r', owner: firstListener }
  const host = { id: 'host', status: async () => 'stopped', start: async () => {}, stop: async () => {} }
  return createFavoriteRefresh(config, db, host, () => now, async () => true)
}

test('refreshing a whole library at once leaves the shared control row alone', async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  const shows = Array.from({ length: 31 }, (_, n) => show(n))
  // Some are favorites already in the calendar, the rest are not favorites.
  const { table, db } = controlTable(Object.fromEntries(shows.slice(0, 10).map(id => [id, now - 5000])))
  const refresh = refresher(db)
  const runs = await Promise.allSettled(shows.map((id, n) => refresh([favorite(id, n < 10 ? n : null)], [], false)))
  expect(runs.filter(run => run.status === 'rejected')).toEqual([])
  expect(table).toMatchObject({ writes: 0, conflicts: 0 })
})

test('a manual refresh still records a favorite added or removed, and an hourly one always reports in', async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  const { table, db } = controlTable({ [show(1)]: now - 5000 })
  const refresh = refresher(db)
  await refresh([favorite(show(2))], [], false)
  expect(table.state().calendar.since).toEqual({ [show(1)]: now - 5000, [show(2)]: now - 1000 })
  await refresh([favorite(show(1), null)], [], false)
  expect(table.state().calendar.since).toEqual({ [show(2)]: now - 1000 })
  expect(table.state().lastRefresh).toBe(now)
  expect(table.writes).toBe(2)
  await refresh([favorite(show(2))], [], true)
  expect(table.state().calendar).toMatchObject({ at: now, through: now })
  expect(table.writes).toBe(3)
})

test('a contested change waits between attempts, and names the failure if it never gets through', async () => {
  const { table, db } = controlTable({})
  const queue = new FavoriteQueue(db, 'jobs', firstListener)
  const wait = vi.fn(async () => {})
  expect(await queue.change(s => ({ ...s, generation: 1 }), wait)).toBe(true)
  expect(wait).not.toHaveBeenCalled()

  let rivals = 3
  table.beforeWrite = () => { if (rivals-- > 0) table.touch() }
  expect(await queue.change(s => ({ ...s, generation: 2 }), wait)).toBe(true)
  expect(wait.mock.calls).toEqual([[1], [2], [3]])
  expect(table.state().generation).toBe(2)

  table.beforeWrite = table.touch
  await expect(queue.change(s => ({ ...s, generation: 3 }), wait)).rejects.toMatchObject({ name: 'BusyWorkerState' })
  expect(table.state().generation).toBe(2)
})

test('the log names what failed without its message', async () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { table, db } = controlTable({})
  table.beforeWrite = () => { throw Object.assign(new Error('sensitive'), { name: 'ThrottlingException' }) }
  await expect(refresher(db)([favorite(show(1))], [], true)).rejects.toThrow('needs attention')
  expect(info).toHaveBeenCalledWith('Favorite preparation', { queued: 0, errors: 1, causes: ['ThrottlingException'], wake: 'empty' })

  const url = 'https://example.test/feed'
  const flow = feedHandlers()
  fakeHttp({ [url]: fixture('show.xml') })
  const podcastId = (await flow.subscribeAndIngest(url)).podcastId!
  const fail = async (name: string) => {
    error.mockClear()
    const refresh = createRefreshFeedsHandler({ store: flow.data.store, episodeLimit: 2,
      afterRefresh: async () => { throw Object.assign(new Error('sensitive'), { name }) } })
    await expect(refresh({ identity: identityOf(firstListener), arguments: { podcastId } })).rejects.toThrow('Favorite preparation unavailable')
    expect(JSON.stringify(error.mock.calls)).not.toContain('sensitive')
    return error.mock.calls[0]
  }
  expect(await fail('AccessDeniedException')).toEqual(['Favorite preparation failed: AccessDeniedException'])
  expect(await fail('https://sensitive.test/feed')).toEqual(['Favorite preparation failed: Error'])
})
