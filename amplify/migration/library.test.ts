import { expect, it } from 'vitest'
import { inventory, migrate, type Target } from './library'

const subject = '00000000-0000-4000-8000-000000000001'
const target: Target = {
  stack: 'test', account: 'test', region: 'us-east-1', pool: 'pool', client: 'client', api: 'api',
  email: 'original@example.invalid', subject,
}
const verified = { ...target, enabled: true, confirmed: true, emailVerified: true }
const seed = [{ model: 'Category' as const, id: 'cat', name: 'News' }]

it('refuses a different stack, ambiguous account or replacement login before assigning anything', () => {
  const start = inventory(verified, seed)
  for (const change of [{ stack: 'other' }, { pool: 'other' }, { emailVerified: false }, { subject: 'other' },
    { email: 'other@example.invalid' }, { enabled: false }, { confirmed: false }, { client: 'other' }, { api: 'other' }]) {
    expect(() => migrate(start, { ...verified, ...change }, seed)).toThrow('Unverified')
  }
})

it('preserves matching graphs and times, hides gaps and never assigns late, conflicting or changed rows', () => {
  const rows = [
    ...seed, { model: 'Podcast', id: 'show', categoryId: 'cat', feedUrl: 'https://example.invalid/private',
      title: 'Title', libraryOrder: 3, favoriteOrder: 2 },
    { model: 'Episode', id: 'old', podcastId: 'show', listing: 'latest', publishedAt: '2001-01-01T00:00:00.000Z' },
    { model: 'EpisodeState', id: 'old', podcastId: 'show', positionSeconds: 80, played: true,
      queueOrder: 3, addedAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-02T00:00:00.000Z' },
    { model: 'Episode', id: 'orphan', podcastId: 'missing' },
    { model: 'EpisodeState', id: 'orphan', podcastId: 'show' },
    { model: 'Episode', id: 'foreign', listenerId: 'other', podcastId: 'show' },
    { model: 'Episode', id: 'ambiguous', listing: 'other', podcastId: 'show' },
  ] as const
  const start = inventory(verified, [...rows, { model: 'Category', id: 'gone' }, { model: 'Category', id: 'modified' }])
  const { writes, report } = migrate(start, verified, [...rows, { model: 'Category' as const, id: 'modified', name: 'Changed' },
    { model: 'Category' as const, id: 'late' }].reverse())
  expect(writes.map(({ after }) => after)).toEqual([
    { ...rows[0], listenerId: subject }, { ...rows[1], listenerId: subject },
    { ...rows[2], listenerId: subject, listing: subject }, { ...rows[3], listenerId: subject },
  ])
  expect(report.Category).toMatchObject({ missing: 1, late: 1, changed: 1 })
  expect(report.Episode).toMatchObject({ conflict: 3 })
  expect(report.EpisodeState).toMatchObject({ conflict: 1 })
  expect(JSON.stringify({ report, records: start.records })).not.toContain('example.invalid')
  const owned = writes.map(({ after }) => after)
  const again = migrate(start, verified, [...owned.slice(0, 3), { ...owned[3], positionSeconds: 100 }])
  expect(again.writes).toEqual([])
  expect(again.report.EpisodeState).toMatchObject({ ownedChanged: 1 })
})

it('copies legacy recording hashes once and resumes only valid migrated pending requests', () => {
  const book = { model: 'BookState' as const, id: 'a'.repeat(64), position: 29, finished: false,
    changedAt: '2025-01-01T00:00:00.000Z' }
  const pending = { model: 'SubscribeRequest' as const, id: 'pending', feedUrl: 'https://example.invalid/paid',
    status: 'pending', expiresAt: 2_000_000_000 }
  const rows = [book, pending, { ...pending, id: 'expired', expiresAt: 1 }, { ...pending, id: 'bad', feedUrl: 'file:///bad' }]
  const start = inventory(verified, rows)
  const result = migrate(start, verified, rows, 1_900_000_000)
  const copy = { ...book, listenerId: subject, bookId: book.id, id: 'book:' + subject + ':' + book.id }
  expect(result.writes.map(({ after }) => after)).toEqual([copy, { ...pending, listenerId: subject }])
  expect(result.requeue).toEqual(['pending'])
  const resumed = migrate(start, verified, [...rows.filter((r) => r !== pending), { ...pending, listenerId: subject },
    { ...copy, position: 80 }], 1_900_000_000)
  expect(resumed.writes).toEqual([])
  expect(resumed.report.BookState.ownedChanged).toBe(1)
  expect(resumed.requeue).toEqual(['pending'])
  expect(resumed.report.SubscribeRequest).toMatchObject({ expired: 1, conflict: 1 })
})

it('keeps shows from deleted categories under Other and recognizes the new subscription after retry', () => {
  const show = { model: 'Podcast' as const, id: 'show', categoryId: 'deleted', title: 'Show', feedUrl: 'https://example.invalid/show' }
  const request = { model: 'SubscribeRequest' as const, id: 'request', feedUrl: 'https://example.invalid/new',
    status: 'pending', expiresAt: 2_000_000_000 }
  const start = inventory(verified, [show, request])
  const result = migrate(start, verified, [show, { ...request, status: 'subscribed', podcastId: 'new', listenerId: subject },
    { model: 'Podcast', id: 'new', listenerId: subject, feedUrl: request.feedUrl }], 1_900_000_000)
  expect(result.writes.map(({ after }) => after.id)).toEqual(['show'])
  expect(result.report.Podcast.missingCategory).toBe(1)
  expect(result.report.SubscribeRequest.settled).toBe(1)
  expect(result.requeue).toEqual([])
})

it('rejects incomplete proof and reports malformed ownership without replaying a request', () => {
  const request = { model: 'SubscribeRequest' as const, id: 'one', feedUrl: 'https://example.invalid/',
    status: 'pending', expiresAt: 2_000_000_000 }
  const start = inventory(verified, [request])
  const broken = JSON.parse(JSON.stringify(start))
  delete broken.target.subject
  expect(() => migrate(broken, verified, [request])).toThrow('Unverified')
  const result = migrate(start, verified, [{ ...request, listenerId: null }], 1_900_000_000)
  expect(result.writes).toEqual([])
  expect(result.requeue).toEqual([])
  expect(result.report.SubscribeRequest.conflict).toBe(1)
})
