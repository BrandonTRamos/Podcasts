import { createHash } from 'node:crypto'
import { normaliseFeedUrl } from '../../amplify/feeds/feedUrl.ts'

export const models = ['Category', 'Podcast', 'Episode', 'EpisodeState', 'BookState', 'SubscribeRequest'] as const
export type Model = typeof models[number]
// Keep DynamoDB numbers as strings. Even an unchanged queue order can lose precision via JS numbers.
export type Item = Record<string, { S?: string; N?: string; BOOL?: boolean; NULL?: boolean }>
export type Rows = Record<Model, Item[]>
export type Index = { name: string; keys: string[] }
export type Page = { Items: Item[]; LastEvaluatedKey?: Item }
export type Store = {
  owner: string
  source: string
  indexes: Record<Model, Index[]>
  scan: (model: Model, cursor?: Item, index?: Index) => Page
  update: (model: Model, before: Item, after: Item) => void
}
export type Snapshot = { version: 1; source: string; owner: string; rows: Rows }
export class Stop extends Error {}
export function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Stop(message)
}

export function byModel<T>(make: (model: Model) => T) {
  return Object.fromEntries(models.map(model => [model, make(model)])) as Record<Model, T>
}

export function hash(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, part) => part && typeof part === 'object' && !Array.isArray(part)
    ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])) : part)
}
export const digest = (value: unknown) => hash(canonical(value))

export function subject(value: unknown): asserts value is string {
  requireThat(typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value), 'Missing or invalid original subject')
}

function text(item: Item, key: string) {
  const value = item[key]?.S
  requireThat(value && value.trim(), `Missing or invalid ${key}`)
  return value
}
export const id = (item: Item) => text(item, 'id')

function timestamp(item: Item, key: string) {
  const value = text(item, key)
  const time = Date.parse(value)
  requireThat(Number.isFinite(time) && new Date(time).toISOString() === value, `Noncanonical ${key}`)
  return time
}

function number(item: Item, key: string) {
  const value = item[key]?.N
  requireThat(value && Number.isFinite(Number(value)), `Invalid ${key}`)
  return Number(value)
}

function validateLegacy(rows: Rows) {
  const maps = byModel(model => new Map(rows[model].map(row => [id(row), row])))
  const feeds = new Set<string>()
  let danglingCategories = 0
  for (const model of models) {
    requireThat(maps[model].size === rows[model].length, 'Duplicate key')
    for (const item of rows[model]) {
      requireThat(!Object.hasOwn(item, 'owner'), 'Not a pristine single-listener snapshot')
      requireThat(!item.__typename || item.__typename.S === model, 'Unexpected model')
      const created = timestamp(item, 'createdAt')
      requireThat(created <= timestamp(item, 'updatedAt'), 'Reversed record timestamps')
      if (model === 'Category') text(item, 'name')
      if (model === 'Podcast' || model === 'SubscribeRequest') {
        const feed = text(item, 'feedUrl')
        requireThat(normaliseFeedUrl(feed) === feed, 'Noncanonical feed')
        if (model === 'Podcast') {
          requireThat(!feeds.has(feed), 'Duplicate feed')
          feeds.add(feed)
          text(item, 'title')
          if (item.lastFetchedAt) timestamp(item, 'lastFetchedAt')
          if (item.categoryId && !item.categoryId.NULL && !maps.Category.has(text(item, 'categoryId'))) danglingCategories++
        } else {
          const expiry = number(item, 'expiresAt')
          // The worker sets the one-day deadline just before AppSync stamps the create.
          requireThat(Number.isSafeInteger(expiry) && expiry > 0 && expiry <= 2147483647 &&
            Math.abs(expiry - created / 1000 - 86400) <= 300, 'Invalid request TTL')
          const status = text(item, 'status')
          if (status === 'subscribed' || status === 'alreadySubscribed') {
            requireThat(maps.Podcast.get(text(item, 'podcastId'))?.feedUrl.S === feed, 'Unmatched request result')
          } else {
            requireThat(['invalidUrl', 'unreachable', 'notAFeed', 'failed'].includes(status) &&
              (!item.podcastId || item.podcastId.NULL), 'Pending or inconsistent request')
          }
        }
      }
      if (model === 'Episode') {
        const podcast = text(item, 'podcastId')
        requireThat(maps.Podcast.has(podcast) && id(item) === `${podcast}:${hash(text(item, 'guid')).slice(0, 32)}`, 'Invalid episode graph')
        requireThat(!item.listing || item.listing.S === 'latest', 'Unexpected listing')
        text(item, 'title')
        text(item, 'enclosureUrl')
        if (item.publishedAt) timestamp(item, 'publishedAt')
      }
      if (model === 'EpisodeState' || model === 'BookState') {
        if (item.changedAt) timestamp(item, 'changedAt')
        const book = model === 'BookState'
        requireThat(typeof item[book ? 'finished' : 'played']?.BOOL === 'boolean', 'Invalid listening flag')
        number(item, book ? 'position' : 'positionSeconds')
        if (book) requireThat(/^[0-9a-f]{64}$/.test(id(item)), 'Expected bare recording hash')
        else {
          requireThat(maps.Episode.get(id(item))?.podcastId.S === text(item, 'podcastId'), 'Orphan or mismatched listening state')
          if (item.addedAt) timestamp(item, 'addedAt')
          if (item.queueOrder) number(item, 'queueOrder')
        }
      }
    }
  }
  return danglingCategories
}

function readAll(store: Store, model: Model, index?: Index) {
  const rows: Item[] = []
  const ids = new Set<string>()
  const seen = new Set<string>()
  let cursor: Item | undefined
  do {
    const page = store.scan(model, cursor, index)
    for (const row of page.Items) {
      requireThat(!ids.has(id(row)), `Duplicate ${model} key in scan`)
      ids.add(id(row))
      rows.push(row)
    }
    cursor = page.LastEvaluatedKey
    if (cursor && !Object.keys(cursor).length) break
    if (cursor) {
      const key = digest(cursor)
      requireThat(!seen.has(key), 'Repeated scan cursor')
      seen.add(key)
    }
  } while (cursor)
  return rows.sort((a, b) => id(a) < id(b) ? -1 : 1)
}

function inventory(store: Store): Snapshot {
  subject(store.owner)
  const rows = byModel(model => readAll(store, model))
  for (const model of models) {
    for (const index of store.indexes[model]) {
      const expected = rows[model].filter(item => index.keys.every(key => Object.hasOwn(item, key)))
      requireThat(digest(readAll(store, model, index)) === digest(expected), `Incomplete or stale ${model} index`)
    }
  }
  return { version: 1, source: store.source, owner: store.owner, rows }
}

function counts(rows: Rows) {
  return byModel(model => rows[model].length)
}

export function inspect(store: Store) {
  const snapshot = inventory(store)
  const danglingCategories = validateLegacy(snapshot.rows)
  return { snapshot, summary: { sha256: digest(snapshot), counts: counts(snapshot.rows), danglingCategories } }
}

function owned(model: Model, row: Item, sub: string) {
  const owner = { S: sub }
  return model === 'Episode' ? { ...row, owner, listing: owner } : { ...row, owner }
}

type Action = 'apply' | 'rollback' | 'verify' | 'verify-original' | 'check-restore'

// A complete preflight precedes the first write. The only legal states of each key
// are its exact backup image and its exact transformation, even on restart.
function reconcile(store: Store, snapshot: Snapshot, action: Action) {
  requireThat(snapshot.version === 1 && store.source === snapshot.source && store.owner === snapshot.owner,
    'Backup belongs to another source or listener')
  const danglingCategories = validateLegacy(snapshot.rows)
  const forward = action === 'apply' || action === 'verify'
  // Backups and restore rehearsals predate the deployment. Only the forward path needs its new indexes.
  if (forward) {
    for (const model of models) {
      requireThat(store.indexes[model].some(index => index.name === 'byOwner' && index.keys.length === 1 && index.keys[0] === 'owner'),
        `Missing ${model} owner index`)
    }
  }
  const current = inventory(store).rows
  const pending: { model: Model; before: Item; after: Item }[] = []
  const expired: string[] = []
  const now = Math.floor(Date.now() / 1000)
  for (const model of models) {
    const live = new Map(current[model].map(row => [id(row), row]))
    for (const original of snapshot.rows[model]) {
      const row = live.get(id(original))
      if (!row && model === 'SubscribeRequest' && number(original, 'expiresAt') <= now) {
        expired.push(id(original))
        continue
      }
      requireThat(row, `Missing ${model}`)
      live.delete(id(original))
      const migrated = owned(model, original, store.owner)
      const before = forward ? original : migrated
      const after = forward ? migrated : original
      const actual = digest(row)
      if (actual === digest(after)) continue
      requireThat(actual === digest(before), `Conflicting ${model} owner, listing or content`)
      pending.push({ model, before, after })
    }
    requireThat(!live.size, `Unexpected ${model}`)
  }
  return { pending, summary: { counts: counts(current), danglingCategories, ttlRemoved: expired.length,
    ttlDigest: digest(expired), dataDigest: digest(current) } }
}

export function migrate(store: Store, snapshot: Snapshot, action: Action) {
  const { pending, summary } = reconcile(store, snapshot, action)
  if (action !== 'apply' && action !== 'rollback') {
    requireThat(!pending.length, 'Rows remain in the wrong migration state')
    return { ...summary, changed: 0 }
  }
  for (const { model, before, after } of pending) store.update(model, before, after)
  const final = reconcile(store, snapshot, action)
  requireThat(!final.pending.length, 'Incomplete migration')
  return { ...final.summary, changed: pending.length }
}
