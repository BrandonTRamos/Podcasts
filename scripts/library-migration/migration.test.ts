import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updateInput } from './aws.ts'
import { createFixture, fixture, seed } from './fixture.ts'
import { id, inspect, migrate, models, type Rows, type Snapshot } from './library.ts'

let directory: string
let original: Snapshot
let file: string
function read(): Snapshot {
  return JSON.parse(readFileSync(file, 'utf8'))
}
function change(mutate: (rows: Rows) => void) {
  const data = read()
  mutate(data.rows)
  writeFileSync(file, JSON.stringify(data))
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'tincan-migration-'))
  file = join(directory, 'fixture.json')
  createFixture(directory, seed())
  original = inspect(fixture(directory)).snapshot
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(directory, { recursive: true, force: true })
})

describe('Private library upgrade: preserve the original listener, including owner-only audiobooks', () => {
  it('scans every page, resumes a partial run, verifies every field and undoes only the two planned labels', () => {
    const store = fixture(directory)
    expect(inspect(store).summary).toMatchObject({ counts: { Category: 1, Podcast: 2, Episode: 3, EpisodeState: 2,
      BookState: 1, SubscribeRequest: 1 }, danglingCategories: 1 })
    const legacy = read()
    const interrupted = { ...store, update(model, before, after) {
      if (model === 'EpisodeState') throw new Error('Maintenance interrupted')
      store.update(model, before, after)
    } } satisfies typeof store
    expect(() => migrate(interrupted, original, 'apply')).toThrow('Maintenance interrupted')
    expect(() => migrate(fixture(directory), original, 'verify')).toThrow('wrong migration state')
    expect(migrate(fixture(directory), original, 'apply').changed).toBe(4)
    const expected = structuredClone(legacy.rows)
    for (const model of models) {
      for (const row of expected[model]) row.owner = { S: legacy.owner }
    }
    for (const row of expected.Episode) row.listing = { S: legacy.owner }
    expect(read().rows).toEqual(expected)
    expect(migrate(store, original, 'verify').ttlRemoved).toBe(0)
    expect(migrate(store, original, 'apply').changed).toBe(0)
    expect(migrate(store, original, 'rollback').changed).toBe(10)
    expect(read()).toEqual(legacy)
    expect(migrate(store, original, 'verify-original').changed).toBe(0)
  })

  it.each<[string, (rows: Rows) => void, RegExp]>([
    ['a foreign owner', rows => { rows.BookState[0].owner = { S: crypto.randomUUID() } }, /Conflicting BookState/],
    ['a missing episode', rows => { rows.Episode.pop() }, /Missing Episode/],
    ['a new request', rows => { rows.SubscribeRequest.push({ ...rows.SubscribeRequest[0], id: { S: crypto.randomUUID() } }) }, /Unexpected SubscribeRequest/],
    ['a changed listening clock', rows => { rows.EpisodeState[0].changedAt = rows.EpisodeState[0].updatedAt }, /Conflicting EpisodeState/],
    ['a new expiry', rows => { rows.SubscribeRequest[0].expiresAt = { N: '1893456000' } }, /Conflicting SubscribeRequest/],
    ['an unmodeled field change', rows => { rows.BookState[0].playbackSpeed = { N: '1.25' } }, /Conflicting BookState/],
  ])('rejects %s before touching even the first page', (_, mutate, reason) => {
    change(mutate)
    const before = read()
    expect(() => migrate(fixture(directory), original, 'apply')).toThrow(reason)
    expect(read()).toEqual(before)
  })

  it.each<[string, (rows: Rows) => void, RegExp]>([
    ['mixed ownership', rows => { rows.Category[0].owner = { S: original.owner } }, /pristine/],
    ['a namespaced audiobook', rows => { rows.BookState[0].id.S = `${crypto.randomUUID()}:${id(rows.BookState[0])}` }, /bare recording/],
    ['an orphan listening state', rows => { rows.Episode.shift() }, /listening state/],
    ['the wrong podcast', rows => { rows.EpisodeState[0].podcastId = rows.Podcast[1].id }, /listening state/],
    ['a changed GUID', rows => { rows.Episode[0].guid = rows.Episode[1].guid }, /episode graph/],
    ['an invalid clock', rows => { rows.BookState[0].changedAt = { S: '2026-02-30T09:00:00.000Z' } }, /changedAt/],
    ['an unfinished job', rows => { rows.SubscribeRequest[0].status = { S: 'pending' } }, /Pending/],
    ['an incorrect request result', rows => { rows.SubscribeRequest[0].podcastId = rows.Podcast[1].id }, /Unmatched/],
    ['milliseconds in the TTL', rows => { rows.SubscribeRequest[0].expiresAt = { N: '1793610000000' } }, /TTL/],
  ])('stops inventory for %s', (_, mutate, reason) => {
    change(mutate)
    expect(() => inspect(fixture(directory))).toThrow(reason)
  })

  it('never assigns bare books or any other legacy row to a replacement subject', () => {
    const replacement = { ...fixture(directory), owner: crypto.randomUUID() }
    expect(() => migrate(replacement, original, 'apply')).toThrow('another source or listener')
    expect(read().rows.BookState).toEqual(original.rows.BookState)
  })

  it('cannot inspect unlabelled rows without an original listener', () => {
    expect(() => inspect({ ...fixture(directory), owner: '' })).toThrow('original subject')
  })

  it('accounts for expired requests without replay on recovery but rejects premature deletion', () => {
    const store = fixture(directory)
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-03T08:59:59.000Z'))
    change(rows => { rows.SubscribeRequest = [] })
    expect(() => migrate(store, original, 'apply')).toThrow('Missing SubscribeRequest')
    vi.advanceTimersByTime(1000)
    expect(migrate(store, original, 'apply').ttlRemoved).toBe(1)
    expect(migrate(store, original, 'rollback').ttlRemoved).toBe(1)
    expect(read().rows.SubscribeRequest).toEqual([])
  })

  it('stops the upgrade before writing if any server owner partition is missing or keyed incorrectly', () => {
    const store = fixture(directory)
    const before = read()
    store.indexes.BookState = []
    expect(() => migrate(store, original, 'apply')).toThrow('Missing BookState owner index')
    expect(read()).toEqual(before)
    store.indexes.BookState = [{ name: 'byOwner', keys: ['id'] }]
    expect(() => migrate(store, original, 'verify')).toThrow('Missing BookState owner index')
  })

  it('refuses a stale date index even if the base table is correct', () => {
    const store = fixture(directory)
    migrate(store, original, 'apply')
    expect(() => migrate({ ...store, scan(model, cursor, index) {
      const page = store.scan(model, cursor, index)
      return index?.name === 'Latest' && cursor ? { Items: [] } : page
    } }, original, 'verify')).toThrow('stale Episode index')
  })

  it('does not overwrite a book rewind between inventory and update or during rollback', () => {
    const store = fixture(directory)
    expect(() => migrate({ ...store, update(model, before, after) {
      if (model === 'BookState') change(rows => { rows.BookState[0].position = { N: '28.5' } })
      store.update(model, before, after)
    } }, original, 'apply')).toThrow('Conditional update')
    expect(() => migrate(store, original, 'rollback')).toThrow('Conflicting BookState')
    expect(read().rows.BookState[0].position).toEqual({ N: '28.5' })
  })

  it('conditions DynamoDB changes on the key, content and absent owner and listing, never rewriting a timestamp', () => {
    const row = original.rows.Episode.find(row => !row.listing)!
    const owner = { S: original.owner }
    const migrated = { ...row, owner, listing: owner }
    const request = updateInput('Episode', 'Episode', row, migrated)
    expect(request.UpdateExpression).toBe('SET #k0 = :next0, #k1 = :next1')
    expect(request.ConditionExpression.split(' AND ')).toEqual(['attribute_not_exists(#k0)', 'attribute_not_exists(#k1)',
      ...Object.keys(row).map((_, i) => `#k${i + 2} = :v${i + 2}`)])
    expect(request.ExpressionAttributeNames).toMatchObject({ '#k0': 'owner', '#k1': 'listing' })
    expect(Object.values(request.ExpressionAttributeValues)).toEqual([...Object.values(row), owner, owner])
    const undo = updateInput('Episode', 'Episode', migrated, row)
    expect(undo.UpdateExpression).toBe('REMOVE #k0, #k1')
    expect(undo.ConditionExpression).toMatch(/^#k0 = :v0 AND #k1 = :v1 AND /)
  })
})
