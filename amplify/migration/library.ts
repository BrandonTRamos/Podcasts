import { createHash } from 'node:crypto'
import { normaliseFeedUrl } from '../feeds/feedUrl'
import { bookStateId } from '../functions/save-book-state/saveBookState'
import { isListenerId } from '../data/listener'

export const models = ['Category', 'Podcast', 'Episode', 'EpisodeState', 'BookState', 'SubscribeRequest'] as const
type Model = typeof models[number]
export type Row = { model: Model; id: string; [key: string]: unknown }
export interface Target {
  account: string
  region: string
  stack: string
  pool: string
  client: string
  api: string
  subject: string
  email: string
}
type Identity = Target & { enabled: boolean; confirmed: boolean; emailVerified: boolean }

function verify(expected: Target, live: Identity) {
  const fields: (keyof Target)[] = ['account', 'region', 'stack', 'api', 'pool', 'client', 'email', 'subject']
  if (!live.enabled || !live.confirmed || !live.emailVerified || !isListenerId(live.subject) ||
      fields.some((key) => typeof expected[key] !== 'string' || !expected[key] || expected[key] !== live[key])) {
    throw new Error('Unverified migration target')
  }
}

export function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v,
  )).digest('hex')
}

export function inventory(target: Identity, rows: Row[]) {
  verify(target, target)
  return { target, records: rows.map((row) => ({ model: row.model, key: hash(row.id), digest: hash(row) })) }
}

type Counts = Partial<Record<'starting' | 'assign' | 'carried' | 'ownedChanged' | 'missing' | 'late' | 'conflict' | 'changed' | 'expired' | 'requeue' | 'failed' | 'missingCategory' | 'settled', number>>

/** Evaluate the approved inventory in parent order, independent of scan order.
 * Only exact pre-cutover matches can enter the write set. */
export function migrate(start: ReturnType<typeof inventory>, live: Identity, rows: Row[], now = Math.floor(Date.now() / 1000)) {
  verify(start.target, live)
  const listenerId = live.subject
  const report = {} as Record<Model, Counts>
  const requeue: string[] = []
  const writes: { before: Row; after: Row }[] = []
  const categories = new Set(rows.filter((row) => row.model === 'Category').map((row) => row.id))
  const podcastsById = new Map<string, Row>()
  for (const row of rows) if (row.model === 'Podcast') podcastsById.set(row.id, row)
  const owned = new Map<string, Row>()
  for (const model of models) {
    const baseline = start.records.filter((entry) => entry.model === model)
    const counts: Counts = report[model] = { starting: baseline.length }
    const count = (reason: keyof Counts) => { counts[reason] = (counts[reason] ?? 0) + 1 }
    const current = new Map(rows.filter((row) => row.model === model).map((row) => [hash(row.id), row]))
    for (const { key, digest } of baseline) {
      const row = current.get(key)
      current.delete(key)
      if (!row) { count('missing'); continue }
      const { listenerId: owner, ...legacy } = row
      if (model === 'BookState') {
        if (!/^[0-9a-f]{64}$/.test(row.id) || 'listenerId' in row || 'bookId' in row) {
          count('conflict')
          continue
        }
        const id = bookStateId(listenerId, row.id)
        const copy = current.get(hash(id))
        if (copy) {
          const { bookId, listenerId: assigned, ...rest } = copy
          if (assigned !== listenerId || bookId !== row.id) count('conflict')
          else count(hash({ ...rest, id: row.id }) === digest ? 'carried' : 'ownedChanged')
        } else if (hash(row) !== digest) count('changed')
        else {
          writes.push({ before: row, after: { ...row, id, listenerId, bookId: row.id } })
          count('assign')
        }
        continue
      }
      if ('listenerId' in row && owner !== listenerId) { count('conflict'); continue }
      if (model === 'SubscribeRequest') {
        if (typeof row.expiresAt !== 'number' || row.expiresAt <= now) { count('expired'); continue }
        const settledPodcast = typeof row.podcastId === 'string' ? podcastsById.get(row.podcastId) : undefined
        if (owner === listenerId && ['subscribed', 'alreadySubscribed'].includes(String(row.status)) &&
            settledPodcast && settledPodcast.listenerId === listenerId && settledPodcast.feedUrl === row.feedUrl) {
          count('settled')
          continue
        }
        if (typeof row.feedUrl !== 'string' || !normaliseFeedUrl(row.feedUrl) ||
            (row.podcastId && !owned.has('Podcast:' + row.podcastId)) ||
            (row.status === 'pending' && row.podcastId)) {
          count('conflict')
          continue
        }
        if (row.status === 'pending' && (owner === listenerId ? hash(legacy) : hash(row)) === digest) {
          requeue.push(row.id)
          count('requeue')
        }
        if (['failed', 'invalidUrl', 'unreachable', 'notAFeed'].includes(String(row.status))) count('failed')
      }
      const episode = owned.get('Episode:' + row.id)
      // Removing a category intentionally leaves a dangling ID for Other.
      if (model === 'Podcast' && row.categoryId && !categories.has(String(row.categoryId))) count('missingCategory')
      if ((model === 'Podcast' && row.categoryId && categories.has(String(row.categoryId)) && !owned.has('Category:' + row.categoryId)) ||
          (model === 'Episode' && (owner ? row.listing !== listenerId : row.listing !== undefined && row.listing !== 'latest')) ||
          ((model === 'Episode' || model === 'EpisodeState') && !owned.has('Podcast:' + row.podcastId)) ||
          (model === 'EpisodeState' && (!episode || episode.podcastId !== row.podcastId))) {
        count('conflict')
        continue
      }
      if (owner === listenerId) {
        const carried = hash(legacy) === digest || (model === 'Episode' &&
          [undefined, 'latest'].some((listing) => hash({ ...legacy, listing }) === digest))
        count(carried ? 'carried' : 'ownedChanged')
        owned.set(model + ':' + row.id, row)
        continue
      }
      if (hash(row) !== digest) { count('changed'); continue }
      const after = { ...row, listenerId, ...(model === 'Episode' ? { listing: listenerId } : {}) }
      owned.set(model + ':' + row.id, after)
      writes.push({ before: row, after })
      count('assign')
    }
    for (const row of current.values()) if (!row.listenerId) count('late')
  }
  return { writes, report, requeue }
}
