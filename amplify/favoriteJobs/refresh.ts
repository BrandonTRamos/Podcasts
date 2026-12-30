import { DynamoDBClient, QueryCommand, TransactWriteItemsCommand, type AttributeValue } from '@aws-sdk/client-dynamodb'
import { adSkippingEligible } from '../data/adSkipping.js'
import { errorName, named, type AfterRefresh, type RefreshedPodcast, type RefreshedRelease } from '../feeds/refreshed.js'
import { dispatch, machine, type Machine } from './dispatch.js'
import { day, FavoriteQueue, validEpisode, validShow, type Calendar } from './queue.js'
import { admissionChecks, authorizedShow, authorizedSource, prepared, releaseOf, type Catalog } from './source.js'

export interface RefreshConfig extends Catalog {
  jobs: string
  index: string
  instance: string
}

// Same cutoffs as the local timer. A manual refresh can add one show to
// the snapshot but cannot remove other favorites or advance their cursor.
export function calendarFor(previous: Calendar, podcasts: RefreshedPodcast[], owner: string, hourly: boolean, now: number) {
  const since: Record<string, number> = hourly ? {} : { ...previous.since }
  for (const show of podcasts) {
    if (show.listenerId !== owner || !validShow(show.id)) continue
    if (typeof show.favoriteOrder === 'number') since[show.id] = previous.since[show.id] ?? previous.at
    else delete since[show.id]
  }
  return { at: hourly ? now : previous.at, through: previous.through, since }
}

export async function recent(db: DynamoDBClient, config: RefreshConfig, start: number, end: number) {
  const result: RefreshedRelease[] = []
  let cursor: Record<string, AttributeValue> | undefined
  do {
    const page = await db.send(new QueryCommand({
      TableName: config.episodes, IndexName: config.index, ExclusiveStartKey: cursor,
      KeyConditionExpression: 'listing = :owner AND publishedAt BETWEEN :start AND :end',
      ExpressionAttributeValues: {
        ':owner': { S: config.owner }, ':start': { S: new Date(start).toISOString() }, ':end': { S: new Date(end).toISOString() },
      },
      ProjectionExpression: 'id, listenerId, podcastId, publishedAt',
    }))
    for (const row of page.Items ?? []) {
      if (row.listenerId?.S === config.owner && row.id?.S && row.podcastId?.S && row.publishedAt?.S) {
        result.push({ id: row.id.S, podcastId: row.podcastId.S, publishedAt: row.publishedAt.S })
      }
    }
    cursor = page.LastEvaluatedKey
  } while (cursor)
  return result
}

export function candidates(
  releases: RefreshedRelease[], since: Record<string, number>, now: number, manual?: string,
) {
  const groups = new Map<string, Map<string, string>>()
  for (const { id, podcastId, publishedAt } of releases) {
    const at = Date.parse(publishedAt)
    if ((manual && manual !== podcastId) || !validEpisode(podcastId, id) || !Object.hasOwn(since, podcastId)
      || !Number.isFinite(at) || at < since[podcastId] || at > now) continue
    const group = groups.get(podcastId) ?? new Map<string, string>()
    group.set(id, publishedAt)
    groups.set(podcastId, group)
  }
  return groups
}

// Operator-only readiness check. Exercise the deployed index, directory,
// scoped reads and admission conditions without enqueuing or sending audio.
async function probe(db: DynamoDBClient, config: RefreshConfig, podcasts: RefreshedPodcast[], now: number) {
  const items = await recent(db, config, now - 14 * day, now)
  const favorites = new Set(podcasts.filter(p => p.listenerId === config.owner && typeof p.favoriteOrder === 'number').map(p => p.id))
  for (const item of items.reverse()) {
    if (!favorites.has(item.podcastId) || !validEpisode(item.podcastId, item.id)) continue
    favorites.delete(item.podcastId)
    const show = await authorizedShow(db, config, item.podcastId)
    if (!show) continue
    const source = await authorizedSource(db, config, show, item.id, item.publishedAt)
    if (!source) continue
    const checks = admissionChecks(config, source, await prepared(db, config, source.episode))
    await db.send(new TransactWriteItemsCommand({
      TransactItems: checks.map(ConditionCheck => ({ ConditionCheck })),
    }))
    return
  }
  throw new Error('No verified public sample')
}

export function createFavoriteRefresh(
  config: RefreshConfig, db: DynamoDBClient, host: Machine, now = Date.now,
  enabled = () => adSkippingEligible(config.owner),
): AfterRefresh {
  const queue = new FavoriteQueue(db, config.jobs, config.owner)
  return async (podcasts, releases, hourly) => {
    if (!hourly && (podcasts.length !== 1 || podcasts[0].listenerId !== config.owner)) return
    const state = await queue.control()
    if (!state || state.instance !== config.instance) return
    const through = now()
    if (state.mode === 'probe') {
      if (!await enabled()) return
      await probe(db, config, podcasts, through)
    }
    const failures: string[] = []
    let queued = 0
    try {
      if (state.mode === 'active' && await enabled()) {
        const previous = state.calendar
        const next = calendarFor(previous, podcasts, config.owner, hourly, through)
        const start = Math.max(previous.through - day, Math.min(...Object.values(next.since)))
        if (start <= through) {
          const indexed = await recent(db, config, start, through)
          const grouped = candidates([...indexed, ...releases], next.since, through, hourly ? undefined : podcasts[0].id)
          for (const [id, items] of grouped) {
            try {
              const pending = []
              for (const [episode, published] of items) {
                if (await queue.seen(episode)) continue
                if (await prepared(db, config, episode)) await queue.remember(episode)
                else pending.push({ episode, published })
              }
              if (!pending.length) continue
              const favorite = await authorizedShow(db, config, id)
              if (!favorite) continue
              for (const item of pending) {
                const source = await authorizedSource(db, config, favorite, item.episode, item.published)
                if (source && await queue.enqueue(releaseOf(source), admissionChecks(config, source))) queued++
              }
            } catch (error) { failures.push(errorName(error)) }
          }
        }
        await queue.change(current => {
          if (current.mode !== 'active' || current.calendar.at !== previous.at || through < previous.at) return
          // Don't skip a release if public verification or a job write failed.
          const calendar = hourly ? { ...next, through: failures.length ? previous.through : through }
            : calendarFor(current.calendar, podcasts, config.owner, false, through)
          // A library refresh runs this once per podcast, all at the same moment.
          // Leave the shared row alone unless this podcast's entry changed.
          const id = podcasts[0]?.id
          if (!hourly && calendar.since[id] === current.calendar.since[id]) return
          return { ...current, calendar, lastRefresh: through }
        })
      }
    } catch (error) { failures.push(errorName(error)) }
    const wake = await dispatch(queue, host, enabled, now)
    const errors = failures.length
    console.info('Favorite preparation', { queued, errors, ...(errors && { causes: [...new Set(failures)] }), wake })
    // The ordinary feed writes have finished. Use the existing function alarm
    // for persistent failures, without turning any podcast into a failed feed.
    if (errors || wake === 'watchdog' || state.mode === 'login' || state.mode === 'fault') {
      throw named('WorkerNeedsAttention', 'Favorite worker needs attention')
    }
  }
}

export function workerConfig(): RefreshConfig | undefined {
  const { FAVORITE_JOBS_TABLE: jobs, FAVORITE_INSTANCE_ID: instance, EPISODES_DATE_INDEX: index,
    PLAYBACK_EPISODES_TABLE: episodes, PODCASTS_TABLE: podcasts, PREPARED_AUDIO_TABLE: recordings,
    PREPARED_AUDIO_LISTENER_ID: owner } = process.env
  if (!jobs || !instance || !index || !episodes || !podcasts || !recordings || !owner) return
  return { jobs, instance, index, episodes, podcasts, recordings, owner }
}

export function favoriteRefresh(): AfterRefresh | undefined {
  const config = workerConfig()
  if (config) return createFavoriteRefresh(config, new DynamoDBClient({}), machine(config.instance))
}
