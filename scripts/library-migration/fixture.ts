import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { byModel, canonical, digest, hash, id, requireThat, type Item, type Snapshot, type Store } from './library.ts'

export function seed(): Snapshot {
  const podcastId = randomUUID()
  const categoryId = randomUUID()
  const feedUrl = 'https://feeds.example.org/library/daily.xml?access=private'
  const published = '2026-11-01T11:30:00.000Z'
  const created = '2026-11-02T09:00:00.000Z'
  const changed = '2026-11-02T10:22:15.242Z'
  const saved = '2026-11-02T11:02:57.008Z'
  const row = (key: string, fields: Record<string, string | number | boolean>): Item => Object.fromEntries(
    Object.entries({ id: key, createdAt: created, updatedAt: saved, ...fields }).map(([key, value]) =>
      [key, typeof value === 'boolean' ? { BOOL: value } : typeof value === 'number' ? { N: String(value) } : { S: value }]),
  )
  const episodes = ['The night sky', 'Finding north', 'A listener question'].map((title, i) => {
    const guid = `urn:uuid:${randomUUID()}`
    const item = row(`${podcastId}:${hash(guid).slice(0, 32)}`, {
      podcastId, guid, title, enclosureUrl: `https://media.example.org/episodes/${i}.mp3`,
    })
    if (i !== 2) item.publishedAt = { S: published }
    if (i !== 0) item.listing = { S: 'latest' }
    return item
  })
  return {
    version: 1, source: randomUUID(), owner: randomUUID(),
    rows: {
      Category: [row(categoryId, { name: 'Science' })],
      Podcast: [row(podcastId, { feedUrl, categoryId, title: 'Backyard astronomy', favoriteOrder: 1.25 }),
        row(randomUUID(), { feedUrl: 'https://radio.example.org/feed', categoryId: randomUUID(), title: 'Local history' })],
      Episode: episodes,
      EpisodeState: [row(id(episodes[0]), { podcastId, positionSeconds: 72.25, played: false, changedAt: changed,
        addedAt: created, queueOrder: 0.125 }), row(id(episodes[1]), { podcastId, positionSeconds: 0, played: true })],
      BookState: [row(hash(`audiobookshelf\nhttps://books.example.org\n${randomUUID()}`), {
        position: 3125.75, finished: false, changedAt: changed,
      })],
      SubscribeRequest: [row(randomUUID(), { feedUrl, status: 'subscribed', podcastId, expiresAt: Date.parse(created) / 1000 + 86400 })],
    },
  }
}

export function createFixture(directory: string, data: Snapshot) {
  writeFileSync(join(directory, 'fixture.json'), canonical(data), { flag: 'wx', mode: 0o600, flush: true })
}

export function fixture(directory: string): Store {
  const path = join(directory, 'fixture.json')
  const read = (): Snapshot => JSON.parse(readFileSync(path, 'utf8'))
  const { owner, source } = read()
  return {
    owner, source,
    indexes: byModel(model => {
      const indexes = [{ name: 'byOwner', keys: ['owner'] }]
      if (model === 'Episode') indexes.push({ name: 'Latest', keys: ['listing', 'publishedAt'] })
      if (model === 'Podcast') indexes.push({ name: 'byFeed', keys: ['feedUrl'] })
      return indexes
    }),
    scan(model, cursor, index) {
      const items = read().rows[model].filter(row => !index || index.keys.every(key => row[key]))
      const start = cursor ? items.findIndex(row => id(row) === id(cursor)) + 1 : 0
      const Items = items.slice(start, start + 1)
      return { Items, LastEvaluatedKey: start + 1 < items.length ? { id: Items[0].id } : undefined }
    },
    update(model, before, after) {
      const data = read()
      const rows = data.rows[model]
      const index = rows.findIndex(row => id(row) === id(before))
      requireThat(index >= 0 && digest(rows[index]) === digest(before), 'Conditional update refused')
      rows[index] = after
      const temp = `${path}.${randomUUID()}`
      writeFileSync(temp, canonical(data), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(temp, path)
    },
  }
}
