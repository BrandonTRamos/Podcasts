import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { isListenerId } from '../../amplify/data/listener.ts'
import { runSchedule, type Schedule } from './worker.ts'

function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error()
  return value
}

function limit(name: string) {
  const value = process.env[name]
  if (value === undefined) return
  if (!/^\d+$/.test(value)) throw new Error()
  return Number(value)
}

function settings(): Schedule {
  required('AD_SKIPPING_GATE_TABLE')
  const owner = required('PREPARED_AUDIO_LISTENER_ID')
  const activatedAt = required('ACTIVATED_AT')
  const favorite = process.env.FAVORITE_SHOW
  const favoriteFeedHash = process.env.FAVORITE_FEED_SHA256
  if (favorite !== undefined || favoriteFeedHash !== undefined) {
    if (!favorite || !/^[a-f0-9]{64}$/.test(favoriteFeedHash ?? '') || process.env.APPROVED_SHOWS !== undefined) throw new Error()
  }
  const approvedShows = favorite ? { [favorite]: 'ordinary' } : JSON.parse(process.env.APPROVED_SHOWS ?? '{}')
  if (!isListenerId(owner) || new Date(activatedAt).toISOString() !== activatedAt
    || !approvedShows || typeof approvedShows !== 'object' || Array.isArray(approvedShows)
    || Object.values(approvedShows).some(method => method !== 'ordinary' && method !== 'curl')) throw new Error()
  return {
    owner, activatedAt, approvedShows, favoriteFeedHash,
    maxAttempts: limit('MAX_ATTEMPTS'), concurrency: limit('CONCURRENCY'),
    clipConcurrency: limit('CLIP_CONCURRENCY'),
    dailyJobs: limit('DAILY_JOBS'), dailyTurns: limit('DAILY_TURNS'),
    Bucket: required('PREPARED_AUDIO_BUCKET'), TableName: required('PREPARED_AUDIO_TABLE'),
    episodes: required('PLAYBACK_EPISODES_TABLE'), podcasts: required('PODCASTS_TABLE'),
    index: required('EPISODES_DATE_INDEX'),
  }
}

async function main() {
  const config = settings()
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const result = await runSchedule(config, { db: new DynamoDBClient({}), s3: new S3Client({}), signal: controller.signal })
    console.log(JSON.stringify({ ...result, requireFavorite: Boolean(config.favoriteFeedHash) }))
    if (result.failed || controller.signal.aborted) process.exitCode = 1
  } catch {
    console.error('TinCan worker run failed')
    process.exitCode = 1
  }
}

await main().catch(() => {
  console.error('Invalid TinCan worker configuration')
  process.exitCode = 1
})
