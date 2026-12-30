import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { marshall } from '@aws-sdk/util-dynamodb'
import { adSkippingEligible } from '../../../amplify/data/adSkipping.ts'
import { day, dayOf, FavoriteQueue, type Claim, type Outcome } from '../../../amplify/favoriteJobs/queue.ts'
import { authorizedShow, authorizedSource, prepared, sourceChecks, type Catalog } from '../../../amplify/favoriteJobs/source.ts'
import { connectCodex } from '../appServer.ts'
import { preflight } from '../astra.ts'
import { runSchedule } from '../worker.ts'

export interface Config extends Catalog {
  jobs: string
  bucket: string
  gate: string
  instance: string
  publisher: string
  region: string
  release?: string
}
export interface Work { config: Config, boot: string, job?: Claim }
export interface Result {
  state: Outcome | 'retry' | 'login' | 'pause' | 'verified'
  resume?: number
  due?: number
  metrics?: { clips: number, tokens: number | null, elapsed: number, cuts: number }
}

type Limit = { usedPercent: number, resetsAt: number }
async function subscription(): Promise<Result | undefined> {
  const server = await connectCodex()
  try {
    const auth = await server.request('account/read', {}) as { account?: { type: string } }
    if (auth?.account?.type !== 'chatgpt') return { state: 'login' }
    const data = await server.request('account/rateLimits/read', {}) as {
      rateLimits: { primary?: Limit, secondary?: Limit | null, credits?: { hasCredits: boolean } }
    }
    const limits = data.rateLimits
    if (!limits?.primary) return { state: 'retry' }
    for (const limit of [limits.primary, limits.secondary]) {
      if (limit && limit.usedPercent >= (limits.credits?.hasCredits ? 99 : 100)) {
        return { state: 'pause', resume: Math.max(Date.now() + 3600_000, limit.resetsAt * 1000) }
      }
    }
    await preflight(server)
  } finally { await server.close() }
}

// The unprivileged, per-episode process has no access to instance credentials.
// No API keys or untrusted title, URL, prompt or exception are logged.
export async function episode({ config, boot, job }: Work): Promise<Result> {
  if (!job) return await subscription() ?? { state: 'verified' }
  const { owner, bucket, recordings, episodes, podcasts } = config
  const db = new DynamoDBClient({})
  const queue = new FavoriteQueue(db, config.jobs, owner)
  const authorize = async () => {
    const s = await queue.control()
    return s?.mode === 'active' && s.phase === 'running' && s.boot === boot && s.instance === config.instance
      && await queue.owns(job, Date.now())
  }
  if (!await authorize() || !await adSkippingEligible(owner)) return { state: 'retry' }
  if (await prepared(db, config, job.episode)) return { state: 'existing' }
  if (job.attempts > 3) return { state: 'exhausted' }
  const favorite = await authorizedShow(db, config, job.show, !!job.requestId)
  if (!favorite || favorite.feedHash !== job.feedHash) return { state: 'excluded' }
  const source = await authorizedSource(db, config, favorite, job.episode, job.published)
  if (!source || source.enclosureHash !== job.enclosureHash) return { state: 'excluded' }
  const unavailable = await subscription()
  if (unavailable) return unavailable
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  const result = await runSchedule({
    owner, Bucket: bucket, TableName: recordings, episodes, podcasts, index: '',
    favoriteFeedHash: source.feedHash, activatedAt: source.published,
    approvedShows: { [source.show]: 'ordinary' }, clipConcurrency: 6, concurrency: 1,
  }, {
    db, s3: new S3Client({}), signal: controller.signal,
    target: {
      requestId: job.requestId, episode: source.episode, show: source.show, published: source.published, enclosureHash: source.enclosureHash,
      showTitle: source.showTitle, episodeTitle: source.episodeTitle, authorize,
      checks: () => [
        ...sourceChecks(config, source),
        queue.fence(job, Date.now()),
        {
          TableName: config.jobs, Key: queue.key('control'),
          ConditionExpression: '#s.#m = :m AND #s.boot = :boot AND #s.phase = :phase',
          ExpressionAttributeNames: { '#s': 'state', '#m': 'mode' },
          ExpressionAttributeValues: marshall({ ':m': 'active', ':boot': boot, ':phase': 'running' }),
        },
      ],
    },
  })
  const status = result.disposition
  const resume = result.paused ? (result.throttled ? status?.resume : (dayOf(Date.now()) + 1) * day) : undefined
  const metrics = { clips: result.turnsToday, tokens: result.modelTokens, elapsed: result.elapsedMs, cuts: result.boundaries.skips }
  if (result.published) return { state: 'published', metrics, resume }
  if (status?.ready || await prepared(db, config, job.episode)) return { state: 'existing', resume }
  if (status?.exhausted) return { state: 'exhausted', metrics, resume }
  if (resume) return { state: 'pause', resume, due: status?.due, metrics }
  return { state: 'retry', due: status?.due, metrics }
}
