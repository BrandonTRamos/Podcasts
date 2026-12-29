import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { GetItemCommand, QueryCommand, type DynamoDBClient, type AttributeValue } from '@aws-sdk/client-dynamodb'
import type { S3Client } from '@aws-sdk/client-s3'
import { adSkippingEligible } from '../../amplify/data/adSkipping.ts'
import { createPreparedAudio } from '../../amplify/preparedAudio/audio.ts'
import { awsAudioStorage } from '../../amplify/preparedAudio/aws.ts'
import { analyzeEpisode, InvalidSource } from './analysis.ts'
import { connectCodex, Throttled } from './appServer.ts'
import type { Server } from './astra.ts'
import { download, PublisherThrottled } from './download.ts'
import { renderEpisode } from './render.ts'

export interface Schedule {
  Bucket: string
  TableName: string
  episodes: string
  podcasts: string
  index: string
  owner: string
  activatedAt: string
  maxAttempts?: number
  concurrency?: number
  clipConcurrency?: number
  dailyJobs?: number
  dailyTurns?: number
  favoriteFeedHash?: string
  approvedShows: Record<string, 'ordinary' | 'curl'>
}

interface Services {
  db: DynamoDBClient
  s3: S3Client
  connect?: () => Server | Promise<Server>
  signal?: AbortSignal
  now?: () => number
  resolve?: (host: string) => Promise<string>
}

async function* releases(db: DynamoDBClient, config: Schedule, start: string, until: string) {
  let cursor: Record<string, AttributeValue> | undefined
  const seen = new Set<string>()
  do {
    const page = await db.send(new QueryCommand({
      TableName: config.episodes, IndexName: config.index, ExclusiveStartKey: cursor,
      KeyConditionExpression: 'listing = :owner AND publishedAt BETWEEN :start AND :end',
      ExpressionAttributeValues: {
        ':owner': { S: config.owner }, ':start': { S: start }, ':end': { S: until },
      },
      ProjectionExpression: 'id, listenerId, podcastId',
    }))
    // Don't fetch enclosures for unapproved subscriptions. Recheck the base
    // records below because this secondary index is eventually consistent.
    for (const row of page.Items ?? []) {
      const id = row.id?.S
      if (!id || seen.has(id) || row.listenerId?.S !== config.owner || !row.podcastId?.S
        || !Object.hasOwn(config.approvedShows, row.podcastId.S)) continue
      seen.add(id)
      yield { id, show: row.podcastId.S }
    }
    cursor = page.LastEvaluatedKey
  } while (cursor)
}

export async function runSchedule(config: Schedule, { db, s3, connect, resolve, signal, now = Date.now }: Services) {
  const { owner, episodes, Bucket, TableName } = config
  const started = performance.now()
  const counts = { published: 0, failed: 0, retries: 0, clipRetries: 0, bytes: 0 }
  const boundaries = { candidates: 0, skips: 0 }
  let seconds = 0
  let modelTokens: number | null = null
  const server = connect ?? ((abort: AbortSignal) => connectCodex(tokens => { modelTokens = (modelTokens ?? 0) + tokens }, abort))
  const storage = awsAudioStorage({ db, s3, Bucket, TableName })
  async function episode(id: string) {
    const { Item } = await db.send(new GetItemCommand({
      TableName: episodes, Key: { id: { S: id } }, ConsistentRead: true,
      ProjectionExpression: 'listenerId, podcastId, enclosureUrl, listing, publishedAt',
    }))
    if (Item?.listenerId?.S !== owner || Item.listing?.S !== owner || !Item.enclosureUrl?.S || !Item.podcastId?.S
      || !Item.publishedAt?.S || Item.publishedAt.S < config.activatedAt || Item.publishedAt.S > new Date(now()).toISOString()
      || !Object.hasOwn(config.approvedShows, Item.podcastId.S)) return null
    const podcast = await db.send(new GetItemCommand({
      TableName: config.podcasts, Key: { id: Item.podcastId }, ConsistentRead: true,
      ProjectionExpression: config.favoriteFeedHash ? 'listenerId, favoriteOrder, feedUrl' : 'listenerId',
    }))
    if (podcast.Item?.listenerId?.S !== owner) return null
    if (config.favoriteFeedHash) {
      const feed = podcast.Item.feedUrl?.S
      if (podcast.Item.favoriteOrder?.N === undefined || !feed
        || createHash('sha256').update(feed).digest('hex') !== config.favoriteFeedHash) return null
    }
    return { listenerId: owner, url: Item.enclosureUrl.S, podcastId: Item.podcastId.S }
  }
  const { openQueue, BudgetPaused } = await import('./queue.ts')
  const queue = openQueue(config, now)
  const report = () => ({
    ...counts, ...queue.report(), boundaries, modelTokens, audioMinutes: seconds / 60, elapsedMs: Math.ceil(performance.now() - started),
  })
  try {
    await queue.recover()
    if (!Object.keys(config.approvedShows).length || !await adSkippingEligible(owner)) return report()
    for (const id of queue.uncertain()) {
      queue.reconcile(id, (await storage.read(owner, id))?.expires)
    }
    const through = now()
    for await (const { id, show } of releases(db, config, queue.start, new Date(through).toISOString())) {
      queue.enqueue(id, show)
    }
    queue.checkpoint(through)
    async function processRelease(id: string) {
      const claim = queue.claim(id)
      if (!claim) return
      if (claim.retry) counts.retries++
      const { dir } = claim
      try {
        const existing = await storage.read(owner, id)
        if (existing) return claim.ready(existing.expires)
        const source = await episode(id)
        if (!source || !await adSkippingEligible(owner)) return claim.fail()
        const currentSource = async () => {
          const current = await episode(id)
          return current?.podcastId === source.podcastId && current.url === source.url ? current : null
        }
        const audio = createPreparedAudio({
          ...storage,
          async save(row) {
            signal?.throwIfAborted()
            claim.publishing(row.expires)
            await storage.save(row)
            claim.ready(row.expires)
          },
        }, currentSource, adSkippingEligible)
        await mkdir(dir, { mode: 0o700 })
        const path = join(dir, 'recording')
        const check = async () => {
          signal?.throwIfAborted()
          claim.renew()
          if (!await adSkippingEligible(owner) || !await currentSource()) throw new Error('Approval lost')
          signal?.throwIfAborted()
        }
        const analyze = (method: 'curl' | 'ordinary') => analyzeEpisode(async () => {
          await check()
          return download(source.url, path, method, resolve, signal).catch(error => {
            signal?.throwIfAborted()
            if (error instanceof PublisherThrottled) throw error
            throw new InvalidSource('Download failed')
          })
        }, server, check, dir, {
          reserve(duration) {
            claim.reserveTurn()
            seconds += duration
          },
          concurrency: queue.clipConcurrency, signal, acquire: () => claim.acquire(),
          throttle: queue.throttle, retry: () => { counts.clipRetries++ },
        })
        const method = config.approvedShows[source.podcastId]
        const result = await analyze(method).catch(error => {
          if (method !== 'curl' || !(error instanceof InvalidSource)) throw error
          return analyze('ordinary')
        })
        boundaries.candidates += result.candidates.filter(item => item.category !== 'editorial').length
        boundaries.skips += result.intervals.length
        await check()
        const { body, recording, format, timeline } = await renderEpisode(path, result, dir, signal)
        await check()
        await audio.publish(owner, id, body, { ...recording, format }, {
          ...recording, version: 2, analysisVersion: result.analysisVersion, intervals: [], timeline,
        })
        counts.bytes += body.length
        counts.published++
      } catch (error) {
        if (signal?.aborted) return claim.defer(false)
        if (error instanceof BudgetPaused) return claim.defer(error.throttled)
        counts.failed++
        claim.fail(error instanceof Throttled)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    const jobs = queue.pending().values()
    async function drain() {
      for (const id of jobs) {
        if (signal?.aborted || queue.paused() || !await adSkippingEligible(owner)) return
        await processRelease(id)
      }
    }
    const workers = await Promise.allSettled(Array.from({ length: queue.concurrency }, drain))
    for (const worker of workers) if (worker.status === 'rejected') throw worker.reason
    return report()
  } finally {
    queue.close()
  }
}
