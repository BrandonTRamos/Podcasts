import { abandoned, SUBSCRIBE_DEADLINE_MS } from '../../data/subscribeDeadline'
import { randomUUID } from 'node:crypto'
import { TransactWriteCommand, type TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb'
import { subject, bookKey } from '../../data/identity'
import type { Action } from '../../data/internal'
import { requestKey } from '../../data/requestKey'
import { db, type Model, read, table } from '../../data/tables'
import { episodeId } from '../../feeds/storeEpisodes'

type Item = NonNullable<TransactWriteCommandInput['TransactItems']>[number]
type Input = Record<string, string | number | boolean | null> & { id: string }
interface Event { field: string; owner: string; input: Input; attempt?: string }

function requireId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing reference')
  return value
}

function parent(model: Model, owner: string, id: string, podcastId?: string): Item {
  return { ConditionCheck: {
    TableName: table(model), Key: { id },
    ConditionExpression: '#owner = :owner AND attribute_not_exists(deleting)' + (podcastId ? ' AND podcastId = :podcast' : ''),
    ExpressionAttributeNames: { '#owner': 'owner' },
    ExpressionAttributeValues: { ':owner': owner, ...(podcastId && { ':podcast': podcastId }) },
  } }
}

function snapshot(model: Model, owner: string, before: { revision?: string } | null) {
  return {
    TableName: table(model),
    ...(!before ? { ConditionExpression: 'attribute_not_exists(id)' } : {
      ConditionExpression: '#owner = :owner AND ' + (before.revision ? 'revision = :revision' : 'attribute_not_exists(revision)'),
      ExpressionAttributeNames: { '#owner': 'owner' },
      ExpressionAttributeValues: { ':owner': owner, ...(before.revision && { ':revision': before.revision }) },
    }),
  }
}

/** The IAM resolver commits the record whose complete image AppSync broadcasts.
 * An opaque revision also guards legacy rows and same-millisecond writers. */
async function commit({ owner, input, attempt }: Event, model: Model, action: Action) {
  const id = requireId(input.id)
  if (model === 'BookState') bookKey(owner, id)
  const before = await read(model, id)
  if ((input.owner !== undefined && input.owner !== owner) || (before && before.owner !== owner)) throw new Error('Denied')
  const condition = snapshot(model, owner, before)
  if (action === 'delete') {
    if (!before) throw new Error('Missing record')
    if (model === 'SubscribeRequest' && ('attempt' in before && before.attempt !== attempt || 'status' in before && before.status === 'pending' && 'expiresAt' in before && !abandoned(before))) {
      throw new Error('Busy request')
    }
    await db.send(new TransactWriteCommand({ TransactItems: [{ Delete: { ...condition, Key: { id } } }] }))
    return before
  }
  const state = model === 'EpisodeState' || model === 'BookState'
  if (!before && action !== 'create') throw new Error('Missing record')
  if (before && action === 'create' && !state) throw new Error('Occupied')
  const guards: Item[] = []
  const patch = { ...input }
  if (model === 'Podcast') {
    if (action === 'create') {
      // Claim and create atomically. A stream replay after deletion cannot
      // claim the same attempt twice, even before its result is delivered.
      const request = requestKey(owner, requireId(input.feedUrl))
      guards.push({ Update: {
        TableName: table('SubscribeRequest'), Key: { id: request },
        UpdateExpression: 'SET podcastId = :id, revision = :revision',
        ConditionExpression: '#owner = :owner AND #status = :pending AND attempt = :attempt AND attribute_not_exists(podcastId) AND expiresAt > :now AND createdAt > :cutoff',
        ExpressionAttributeNames: { '#owner': 'owner', '#status': 'status' },
        ExpressionAttributeValues: { ':owner': owner, ':pending': 'pending', ':attempt': requireId(attempt), ':id': id,
          ':now': Math.floor(Date.now() / 1000), ':cutoff': new Date(Date.now() - SUBSCRIBE_DEADLINE_MS).toISOString(), ':revision': randomUUID() },
      } })
    } else if (input.feedUrl !== undefined || (before && 'deleting' in before && attempt !== 'deleting')) throw new Error('Immutable podcast')
    if (attempt === 'deleting') patch.deleting = true
    if (input.categoryId != null) guards.push(parent('Category', owner, requireId(input.categoryId)))
  }
  if (model === 'Episode' || model === 'EpisodeState') {
    const podcastId = requireId(input.podcastId)
    if (before && 'podcastId' in before && before.podcastId !== podcastId) throw new Error('Wrong podcast')
    guards.push(parent('Podcast', owner, podcastId))
    if (model === 'Episode') {
      if (episodeId(podcastId, requireId(input.guid)) !== id) throw new Error('Wrong episode')
      patch.listing = owner
    } else {
      guards.push(parent('Episode', owner, id, podcastId))
      // Required create defaults are not listening changes if another writer
      // created the record between the caller's read and this transaction.
      if (before && action === 'create') {
        const [position, played] = JSON.parse(requireId(attempt)) as boolean[]
        if (!position) delete patch.positionSeconds
        if (!played) delete patch.played
      }
    }
  }
  if (model === 'SubscribeRequest') {
    if (action === 'create') {
      if (requestKey(owner, requireId(input.feedUrl)) !== id || input.status !== 'pending' || input.podcastId) throw new Error('Invalid request')
    } else {
      if (!before || !('status' in before) || before.status !== 'pending' || abandoned(before) || before.attempt !== attempt || input.feedUrl || input.attempt) {
        throw new Error('Settled request')
      }
      if (before.podcastId && (input.status === 'alreadySubscribed' || (input.podcastId && input.podcastId !== before.podcastId))) {
        throw new Error('Attempt already claimed')
      }
      if (input.podcastId) {
        const podcastId = requireId(input.podcastId)
        const check = parent('Podcast', owner, podcastId).ConditionCheck!
        check.ConditionExpression += ' AND feedUrl = :url'
        check.ExpressionAttributeValues![':url'] = before.feedUrl
        guards.push({ ConditionCheck: check })
      }
    }
  }
  if (state) {
    const changed = Date.parse(requireId(input.changedAt))
    patch.changedAt = new Date(changed).toISOString()
    if (before && 'changedAt' in before && before.changedAt && Date.parse(before.changedAt) > changed) {
      await db.send(new TransactWriteCommand({ TransactItems: [...guards, { ConditionCheck: { ...condition, Key: { id } } }] }))
      return before
    }
  }
  const now = new Date(Math.max(Date.now(), before ? Date.parse(before.updatedAt) + 1 : 0)).toISOString()
  const row: Record<string, unknown> = {
    ...before, ...patch, id, owner, __typename: model, createdAt: before?.createdAt ?? now, updatedAt: now, revision: randomUUID(),
  }
  for (const key of Object.keys(patch)) if (patch[key] === null) delete row[key]
  await db.send(new TransactWriteCommand({ TransactItems: [...guards, { Put: { ...condition, Item: row } }] }))
  return row
}

export async function handler(event: Event) {
  const match = /^(create|update|delete)(Podcast|Category|Episode|EpisodeState|BookState|SubscribeRequest)$/.exec(event.field)
  if (!match) throw new Error('Invalid operation')
  subject(event.owner)
  for (let n = 0; n < 4; n++) {
    try {
      return await commit(event, match[2] as Model, match[1] as Action)
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') break
    }
  }
  throw new Error('Library write refused')
}
