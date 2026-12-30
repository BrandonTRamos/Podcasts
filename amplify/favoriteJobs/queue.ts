import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  DynamoDBClient, GetItemCommand, PutItemCommand, QueryCommand, TransactWriteItemsCommand, UpdateItemCommand,
  type AttributeValue, type ConditionCheck,
} from '@aws-sdk/client-dynamodb'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'
import { isListenerId } from '../data/listener.js'
import { named } from '../feeds/refreshed.js'

export const minute = 60_000
export const day = 1440 * minute
export const dayOf = (ms: number) => Math.floor(ms / day)
export const validShow = (id: string) => isListenerId(id) || /^[a-f0-9]{64}$/.test(id)
export const validEpisode = (show: string, id: string) => validShow(show) &&
  id.startsWith(show + ':') && /^[a-f0-9]{32}$/.test(id.slice(show.length + 1))

export interface Calendar {
  at: number
  through: number
  since: Record<string, number>
}

export interface Control {
  mode: 'off' | 'probe' | 'active' | 'login' | 'fault' | 'maintenance'
  phase: 'idle' | 'starting' | 'running' | 'stopping'
  instance: string
  generation: number
  calendar: Calendar
  boot?: string
  release?: string
  started?: number
  beat?: number
  stopping?: number
  pauseUntil?: number
  wake?: { token: string, until: number }
  usage?: { day: number, starts: number }
  reason?: string
  verifiedAt?: number
  completedAt?: number
  lastRefresh?: number
}

export interface Release {
  episode: string
  show: string
  published: string
  feedHash: string
  enclosureHash: string
}

export interface Job extends Release {
  requestId?: string
  attempts: number
  due: number
  token?: string
  until?: number
}
export interface Claim extends Job { token: string, until: number }

export type Outcome = 'published' | 'existing' | 'excluded' | 'exhausted'
const conflict = (e: unknown) => e instanceof Error && e.name === 'ConditionalCheckFailedException'
// Random, so writers that collided once don't collide again in step.
const backoff = (attempt: number) => delay(Math.random() * Math.min(1000, 25 * 2 ** attempt))
const encode = (data: object) => marshall(data, { removeUndefinedValues: true })
const jobId = (episode: string) => 'job#' + episode
const receipt = (episode: string) => 'seen#' + episode

/** One partition per Listener. Only pending work appears under job#. Each
 * receipt survives both the active job and expiry of the prepared recording. */
export class FavoriteQueue {
  readonly db: DynamoDBClient
  readonly table: string
  readonly owner: string
  constructor(db: DynamoDBClient, table: string, owner: string) {
    if (!isListenerId(owner) || !table) throw new Error('Invalid worker scope')
    this.db = db
    this.table = table
    this.owner = owner
  }
  key(id: string) { return { listenerId: { S: this.owner }, id: { S: id } } }

  private async read(id: string) {
    const { Item } = await this.db.send(new GetItemCommand({
      TableName: this.table, Key: this.key(id), ConsistentRead: true,
    }))
    return Item ? unmarshall(Item) : undefined
  }

  async control(): Promise<Control | undefined> {
    const record = await this.read('control')
    return record?.state as Control | undefined
  }

  // The controller is installed disabled by the operator. A missing row
  // never arms the worker. Enqueue and all state changes advance revision.
  async change(
    transform: (state: Control) => Control | undefined, wait: (attempt: number) => Promise<void> = backoff,
  ): Promise<boolean> {
    for (let i = 0; i < 10; i++) {
      if (i) await wait(i)
      const row = await this.read('control')
      if (!row?.state || !Number.isSafeInteger(row.revision)) return false
      const state = transform(row.state as Control)
      if (!state) return false
      try {
        await this.db.send(new UpdateItemCommand({
          TableName: this.table, Key: this.key('control'),
          ConditionExpression: 'revision = :old',
          UpdateExpression: 'SET #state = :next, revision = :rev',
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: encode({ ':old': row.revision, ':next': state, ':rev': row.revision + 1 }),
        }))
        return true
      } catch (error) { if (!conflict(error)) throw error }
    }
    throw named('BusyWorkerState', 'Busy worker state')
  }

  async seen(episode: string) { return Boolean(await this.read(receipt(episode))) }

  // A manual or pre-migration publication must also stay suppressed after
  // the 30-day playback row expires. Do not replace a concurrent receipt.
  async remember(episode: string) {
    try {
      await this.db.send(new PutItemCommand({
        TableName: this.table, Item: { ...this.key(receipt(episode)), outcome: { S: 'existing' } },
        ConditionExpression: 'attribute_not_exists(id)',
      }))
    } catch (error) { if (!conflict(error)) throw error }
  }

  async pending(episode: string) {
    return await this.read(jobId(episode)) as Job | undefined
  }

  async enqueue(release: Release, checks: ConditionCheck[], requested = false) {
    if (!validEpisode(release.show, release.episode)) throw new Error('Invalid episode')
    const TableName = this.table
    const insert = (id: string, data: object, replace = false) => ({
      Put: { TableName, Item: { ...this.key(id), ...encode(data) }, ConditionExpression: replace ? undefined : 'attribute_not_exists(id)' },
    })
    // A manual request can coincide with automatic admission. Upgrade the
    // unclaimed job in place, keeping all retry charges and any backoff.
    const job = requested ? { Update: {
      TableName, Key: this.key(jobId(release.episode)),
      ConditionExpression: 'attribute_not_exists(requestId) AND attribute_not_exists(#token)',
      UpdateExpression: 'SET requestId = :request, episode = :episode, #show = :show, published = :published, '
        + 'feedHash = :feed, enclosureHash = :enclosure, due = if_not_exists(due, :zero), attempts = if_not_exists(attempts, :zero)',
      ExpressionAttributeNames: { '#show': 'show', '#token': 'token' },
      ExpressionAttributeValues: encode({
        ':request': randomUUID(), ':episode': release.episode, ':show': release.show, ':published': release.published,
        ':feed': release.feedHash, ':enclosure': release.enclosureHash, ':zero': 0,
      }),
    } } : insert(jobId(release.episode), { ...release, due: 0, attempts: 0 })
    // Only an explicit request can replace a terminal receipt. The job and
    // absence of a recording are still checked in this same transaction.
    try {
      await this.db.send(new TransactWriteItemsCommand({ TransactItems: [
        ...checks.map(ConditionCheck => ({ ConditionCheck })),
        job,
        insert(receipt(release.episode), { outcome: 'queued' }, requested),
        { Update: {
          TableName, Key: this.key('control'),
          ConditionExpression: '#s.#mode = :active',
          UpdateExpression: 'SET #s.generation = #s.generation + :one ADD revision :one',
          ExpressionAttributeNames: { '#s': 'state', '#mode': 'mode' },
          ExpressionAttributeValues: encode({ ':one': 1, ':active': 'active' }),
        } },
      ] }))
      return true
    } catch (error) {
      // Includes a lost acknowledgement and a concurrent manual/hourly winner.
      if (requested) {
        const winner = await this.pending(release.episode)
        if (winner?.requestId || winner?.token) return false
      } else if (await this.seen(release.episode)) return false
      throw error
    }
  }

  async jobs() {
    const tasks: Job[] = []
    let cursor: Record<string, AttributeValue> | undefined
    do {
      const response = await this.db.send(new QueryCommand({
        TableName: this.table, ConsistentRead: true, ExclusiveStartKey: cursor,
        KeyConditionExpression: 'listenerId = :owner AND begins_with(id, :prefix)',
        ExpressionAttributeValues: encode({ ':owner': this.owner, ':prefix': 'job#' }),
      }))
      for (const item of response.Items ?? []) {
        const job = unmarshall(item) as Job
        tasks.push(job)
      }
      cursor = response.LastEvaluatedKey
    } while (cursor)
    return tasks
  }

  async due(now: number) {
    const tasks = (await this.jobs()).filter(job => job.due <= now && (job.until ?? 0) <= now)
    return tasks.sort((a, b) => a.due - b.due || a.published.localeCompare(b.published))
  }

  async claim(job: Job, now: number): Promise<Claim | undefined> {
    if (!validEpisode(job.show, job.episode)) throw new Error('Invalid queue entry')
    const token = randomUUID()
    const until = now + 30 * minute
    try {
      const { Attributes } = await this.db.send(new UpdateItemCommand({
        TableName: this.table, Key: this.key(jobId(job.episode)),
        ConditionExpression: 'due <= :now AND (attribute_not_exists(#until) OR #until <= :now) AND attempts = :attempts',
        UpdateExpression: 'SET #token = :token, #until = :until ADD attempts :one',
        ExpressionAttributeNames: { '#token': 'token', '#until': 'until' },
        ExpressionAttributeValues: encode({ ':token': token, ':until': until, ':now': now, ':one': 1, ':attempts': job.attempts }),
        ReturnValues: 'ALL_NEW',
      }))
      return unmarshall(Attributes!) as Claim
    } catch (error) { if (!conflict(error)) throw error }
  }

  fence(job: Claim, now: number): ConditionCheck {
    return {
      TableName: this.table, Key: this.key(jobId(job.episode)),
      ConditionExpression: '#token = :token AND #until > :now',
      ExpressionAttributeNames: { '#token': 'token', '#until': 'until' },
      ExpressionAttributeValues: encode({ ':token': job.token, ':now': now }),
    }
  }

  async owns(job: Claim, now: number) {
    const row = await this.read(jobId(job.episode))
    return row?.token === job.token && row.until > now
  }

  async renew(job: Claim, now: number) {
    const fence = this.fence(job, now)
    await this.db.send(new UpdateItemCommand({
      ...fence, UpdateExpression: 'SET #until = :end',
      ExpressionAttributeValues: { ...fence.ExpressionAttributeValues, ...encode({ ':end': now + 30 * minute }) },
    }))
  }

  async defer(job: Claim, now: number, due: number, refund = false) {
    const fence = this.fence(job, now)
    await this.db.send(new UpdateItemCommand({
      ...fence, UpdateExpression: 'SET due = :due, attempts = :attempts REMOVE #token, #until',
      ExpressionAttributeValues: { ...fence.ExpressionAttributeValues, ...encode({ ':due': due, ':attempts': job.attempts - Number(refund) }) },
    }))
  }

  async finish(job: Claim, now: number, outcome: Outcome) {
    await this.db.send(new TransactWriteItemsCommand({ TransactItems: [
      { Delete: this.fence(job, now) },
      { Update: {
        TableName: this.table, Key: this.key(receipt(job.episode)),
        ConditionExpression: 'attribute_exists(id)',
        UpdateExpression: 'SET outcome = :result, finishedAt = :now, attempts = :attempts',
        ExpressionAttributeValues: encode({ ':result': outcome, ':now': now, ':attempts': job.attempts }),
      } },
    ] }))
  }
}
