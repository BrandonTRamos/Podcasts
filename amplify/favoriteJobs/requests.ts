import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb'
import { adSkippingEligible } from '../data/adSkipping.js'
import { listenerIdOf, type ListenerEvent } from '../data/listener.js'
import { dispatch, machine, type Machine } from './dispatch.js'
import { FavoriteQueue, validEpisode } from './queue.js'
import { workerConfig, type RefreshConfig } from './refresh.js'
import { admissionChecks, authorizedShow, authorizedSource, prepared, releaseOf } from './source.js'

export interface RemovalEvent extends ListenerEvent {
  fieldName?: string
  info?: { fieldName: string }
  arguments?: { episodeId?: string }
}

export function createRemovalHandler(config: RefreshConfig, db: DynamoDBClient, host: Machine, now = Date.now) {
  const queue = new FavoriteQueue(db, config.jobs, config.owner)
  const enabled = () => adSkippingEligible(config.owner)

  async function owned(episode: string, show: string) {
    if (!validEpisode(show, episode)) return false
    const { Item } = await db.send(new GetItemCommand({
      TableName: config.episodes, Key: { id: { S: episode } },
      ConsistentRead: true, ProjectionExpression: 'listenerId, podcastId',
    }))
    return Item?.listenerId?.S === config.owner && Item.podcastId?.S === show
  }

  async function jobs() {
    const state = await queue.control()
    if (!state || state.instance !== config.instance) return null
    const items = []
    for (const job of await queue.jobs()) {
      if (!await owned(job.episode, job.show)) continue
      const processing = state.phase === 'running' && job.token && (job.until ?? 0) > now()
      items.push({ episodeId: job.episode, status: processing ? 'processing' : 'queued' })
    }
    return await enabled() ? JSON.stringify({ active: state.mode === 'active', jobs: items }) : null
  }

  async function request(id?: string) {
    if (typeof id !== 'string') return null
    const show = id.split(':', 1)[0]
    if (!await owned(id, show)) return null
    const state = await queue.control()
    if (state?.mode !== 'active' || state.instance !== config.instance) return null
    if (await queue.pending(id)) return 'queued'
    if (await prepared(db, config, id)) return 'existing'
    const podcast = await authorizedShow(db, config, show, true)
    if (!podcast) return 'unavailable'
    const source = await authorizedSource(db, config, podcast, id)
    if (!source || !(Date.parse(source.published) <= now())) return 'unavailable'
    if (await queue.enqueue(releaseOf(source), admissionChecks(config, source), true)) {
      // Admission is durable. Don't wait out a shutdown in an AppSync call.
      // The hourly refresher reconciles a missed wake or cooldown.
      await dispatch(queue, host, enabled, now, undefined, 0).catch(() => console.warn('Ad removal wake deferred'))
    }
    return 'queued'
  }

  return async (event: RemovalEvent) => {
    try {
      if (listenerIdOf(event) !== config.owner || !await enabled()) return null
      const field = event.fieldName ?? event.info?.fieldName
      if (field === 'adRemovalJobs') return await jobs()
      if (field === 'requestAdRemoval') return await request(event.arguments?.episodeId)
      return null
    } catch {
      return null
    }
  }
}

export function removalHandler() {
  const config = workerConfig()
  if (config) return createRemovalHandler(config, new DynamoDBClient({}), machine(config.instance))
}
