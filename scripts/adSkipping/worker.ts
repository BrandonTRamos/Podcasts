import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { GetItemCommand, QueryCommand, TransactWriteItemsCommand, type DynamoDBClient, type AttributeValue } from '@aws-sdk/client-dynamodb'
import { marshall } from '@aws-sdk/util-dynamodb'
import type { S3Client } from '@aws-sdk/client-s3'
import { adSkippingEligible } from '../../amplify/data/adSkipping.ts'
import { createPreparedAudio } from '../../amplify/preparedAudio/audio.ts'
import { awsAudioStorage } from '../../amplify/preparedAudio/aws.ts'
import { analyzeEpisode, InvalidSource } from './analysis.ts'
import { connectCodex, Throttled } from './appServer.ts'
import type { Server } from './astra.ts'
import { download, PublisherThrottled } from './download.ts'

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
  dailyJobs?: number
  dailyTurns?: number
  approvedShows: Record<string, 'ordinary' | 'curl'>
}

interface Services {
  db: DynamoDBClient
  s3: S3Client
  connect?: () => Server | Promise<Server>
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

export async function runSchedule(config: Schedule, { db, s3, connect, resolve, now = Date.now }: Services) {
  const { owner, episodes, Bucket, TableName } = config
  const started = performance.now()
  const counts = { published: 0, failed: 0, retries: 0, bytes: 0 }
  let seconds = 0
  let modelTokens: number | null = null
  const server = connect ?? (() => connectCodex(tokens => { modelTokens = (modelTokens ?? 0) + tokens }))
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
      TableName: config.podcasts, Key: { id: Item.podcastId }, ConsistentRead: true, ProjectionExpression: 'listenerId',
    }))
    if (podcast.Item?.listenerId?.S !== owner) return null
    return { listenerId: owner, url: Item.enclosureUrl.S, podcastId: Item.podcastId.S }
  }
  const { openQueue, BudgetPaused } = await import('./queue.ts')
  const queue = openQueue(config, now)
  const report = () => ({
    ...counts, ...queue.report(), modelTokens, audioMinutes: seconds / 60, elapsedMs: Math.ceil(performance.now() - started),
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
            claim.publishing(row.expires)
            // Rechecking before a write still leaves a revocation race. Make
            // the gate and first publication one atomic DynamoDB decision.
            await db.send(new TransactWriteItemsCommand({ TransactItems: [
              { ConditionCheck: {
                TableName: process.env.AD_SKIPPING_GATE_TABLE, Key: marshall({ id: 'pilot' }),
                ConditionExpression: '#enabled = :yes AND #owner = :owner',
                ExpressionAttributeNames: { '#enabled': 'enabled', '#owner': 'owner' },
                ExpressionAttributeValues: marshall({ ':yes': true, ':owner': owner }),
              } },
              { Put: { TableName, Item: marshall(row), ConditionExpression: 'attribute_not_exists(listenerId)' } },
            ] }))
            claim.ready(row.expires)
          },
        }, currentSource, adSkippingEligible)
        await mkdir(dir, { mode: 0o700 })
        const path = join(dir, 'recording')
        const check = async () => {
          claim.renew()
          if (!await adSkippingEligible(owner) || !await currentSource()) throw new Error('Approval lost')
        }
        const analyze = (method: 'curl' | 'ordinary') => analyzeEpisode(async () => {
          await check()
          return download(source.url, path, method, resolve).catch(error => {
            if (error instanceof PublisherThrottled) throw error
            throw new InvalidSource('Download failed')
          })
        }, server, async duration => {
          await check()
          claim.reserveTurn()
          seconds += duration
        }, dir)
        const method = config.approvedShows[source.podcastId]
        const result = await analyze(method).catch(error => {
          if (method !== 'curl' || !(error instanceof InvalidSource)) throw error
          return analyze('ordinary')
        })
        const recording = { recordingId: result.recordingId, digest: result.sha256, durationSeconds: result.duration }
        const body = await readFile(path)
        await audio.publish(owner, id, body, recording, {
          ...recording, version: 1, analysisVersion: result.analysisVersion, intervals: result.intervals,
        })
        counts.bytes += body.length
        counts.published++
      } catch (error) {
        if (error instanceof BudgetPaused) return claim.defer()
        counts.failed++
        claim.fail(error instanceof Throttled)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    const jobs = queue.pending().values()
    async function drain() {
      for (const id of jobs) {
        if (queue.paused() || !await adSkippingEligible(owner)) return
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
