import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GetItemCommand, QueryCommand, type DynamoDBClient, type AttributeValue } from '@aws-sdk/client-dynamodb'
import type { S3Client } from '@aws-sdk/client-s3'
import { adSkippingEligible } from '../../amplify/data/adSkipping.ts'
import { createPreparedAudio } from '../../amplify/preparedAudio/audio.ts'
import { awsAudioStorage } from '../../amplify/preparedAudio/aws.ts'
import { analyzeEpisode, InvalidSource } from './analysis.ts'
import type { Server } from './astra.ts'
import { download } from './download.ts'

export interface Schedule {
  Bucket: string
  TableName: string
  episodes: string
  podcasts: string
  index: string
  owner: string
  activatedAt: string
  approvedShows: Record<string, 'ordinary' | 'curl'>
}

interface Services {
  db: DynamoDBClient
  s3: S3Client
  connect?: () => Server | Promise<Server>
  resolve?: (host: string) => Promise<string>
}

async function* releases(db: DynamoDBClient, config: Schedule) {
  let cursor: Record<string, AttributeValue> | undefined
  const until = new Date().toISOString()
  const seen = new Set<string>()
  do {
    const page = await db.send(new QueryCommand({
      TableName: config.episodes, IndexName: config.index, ExclusiveStartKey: cursor,
      KeyConditionExpression: 'listing = :owner AND publishedAt BETWEEN :start AND :end',
      ExpressionAttributeValues: {
        ':owner': { S: config.owner }, ':start': { S: config.activatedAt }, ':end': { S: until },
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
      yield id
    }
    cursor = page.LastEvaluatedKey
  } while (cursor)
}

export async function runSchedule(config: Schedule, { db, s3, connect, resolve }: Services) {
  const { owner, episodes, Bucket, TableName } = config
  const counts = { published: 0, failed: 0 }
  if (!Object.keys(config.approvedShows).length || !await adSkippingEligible(owner)) return counts
  const storage = awsAudioStorage({ db, s3, Bucket, TableName })
  async function episode(id: string) {
    const { Item } = await db.send(new GetItemCommand({
      TableName: episodes, Key: { id: { S: id } }, ConsistentRead: true,
      ProjectionExpression: 'listenerId, podcastId, enclosureUrl, listing, publishedAt',
    }))
    if (Item?.listenerId?.S !== owner || Item.listing?.S !== owner || !Item.enclosureUrl?.S || !Item.podcastId?.S
      || !Item.publishedAt?.S || Item.publishedAt.S < config.activatedAt || Item.publishedAt.S > new Date().toISOString()
      || !Object.hasOwn(config.approvedShows, Item.podcastId.S)) return null
    const podcast = await db.send(new GetItemCommand({
      TableName: config.podcasts, Key: { id: Item.podcastId }, ConsistentRead: true, ProjectionExpression: 'listenerId',
    }))
    if (podcast.Item?.listenerId?.S !== owner) return null
    return { listenerId: owner, url: Item.enclosureUrl.S, podcastId: Item.podcastId.S }
  }
  for await (const id of releases(db, config)) {
    if (await storage.read(owner, id)) continue
    const source = await episode(id)
    if (!source) continue
    if (!await adSkippingEligible(owner)) break
    const currentSource = async () => {
      const current = await episode(id)
      return current?.podcastId === source.podcastId && current.url === source.url ? current : null
    }
    const audio = createPreparedAudio(storage, currentSource, adSkippingEligible)
    const dir = await mkdtemp(join(tmpdir(), 'tincan-download-'))
    try {
      const path = join(dir, 'recording')
      const check = async () => {
        if (!await adSkippingEligible(owner) || !await currentSource()) throw new Error('Approval lost')
      }
      const analyze = (method: 'curl' | 'ordinary') => analyzeEpisode(async () => {
        await check()
        return download(source.url, path, method, resolve).catch(() => {
          throw new InvalidSource('Download failed')
        })
      }, connect, check)
      const method = config.approvedShows[source.podcastId]
      const result = await analyze(method).catch(error => {
        if (method !== 'curl' || !(error instanceof InvalidSource)) throw error
        return analyze('ordinary')
      })
      const recording = { recordingId: result.recordingId, digest: result.sha256, durationSeconds: result.duration }
      await audio.publish(owner, id, await readFile(path), recording, {
        ...recording, version: 1, analysisVersion: result.analysisVersion, intervals: result.intervals,
      })
      counts.published++
    } catch {
      counts.failed++
      if (!await adSkippingEligible(owner)) break
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  return counts
}
