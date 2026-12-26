import { BatchGetItemCommand, QueryCommand, type AttributeValue, type DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { adSkippingOwner } from '../data/adSkipping.js'
import { listenerIdOf, type ListenerEvent } from '../data/listener.js'
import { retentionDays } from './audio.js'

type Row = Record<string, AttributeValue>
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9:_-]{1,1024}$/.test(value)
const digest = (value?: string) => /^[a-f0-9]{64}$/.test(value ?? '')

// Only published v2 rows qualify, including zero-cut recordings. Missing audio
// or a changed timing map will still be caught by the full playback resolver.
function marker(row: Row, owner: string, now: number) {
  const episodeId = row.episodeId?.S
  const expires = Number(row.expires?.N)
  const manifest = row.manifest?.M
  if (row.listenerId?.S !== owner || !id(episodeId) || row.status?.S !== 'ready' || row.correctionFor ||
      !row.objectVersion?.S || !Number.isSafeInteger(expires) || expires <= now || expires > now + retentionDays * 86_400 ||
      manifest?.version?.N !== '2' || manifest.intervals?.L?.length !== 0 ||
      !digest(manifest.timelineDigest?.S) || !digest(manifest.digest?.S) ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(manifest.recordingId?.S ?? '') ||
      !/^[a-zA-Z0-9._-]{1,128}$/.test(manifest.analysisVersion?.S ?? '')) return []
  const duration = Number(manifest.durationSeconds?.N)
  return Number.isFinite(duration) && duration > 0 ? [{ episodeId, expires }] : []
}

async function owned(db: DynamoDBClient, table: string, owner: string, candidates: { episodeId: string, expires: number }[]) {
  if (!candidates.length) return []
  const batch = await db.send(new BatchGetItemCommand({
    RequestItems: {
      [table]: {
        ConsistentRead: true, ProjectionExpression: 'id, listenerId',
        Keys: candidates.map(({ episodeId }) => ({ id: { S: episodeId } })),
      },
    },
  }))
  // Never advance the cursor past an unverified partial result.
  if (batch.UnprocessedKeys?.[table]?.Keys?.length) throw new Error('Incomplete ownership lookup')
  const owners = new Set(batch.Responses?.[table]?.filter(row => row.listenerId?.S === owner).map(row => row.id?.S))
  return candidates.filter(item => owners.has(item.episodeId))
}

/** No media reads or signed URLs. A caller can advance only within its own
 * partition. The public cursor is always an authorized Episode from this page. */
export async function preparedEpisodes(db: DynamoDBClient, event: ListenerEvent, after?: string | null) {
  const { PREPARED_AUDIO_TABLE: recordings, PLAYBACK_EPISODES_TABLE: episodes } = process.env
  if (!recordings || !episodes || !process.env.PREPARED_AUDIO_BUCKET || (after != null && !id(after))) return null
  try {
    const owner = listenerIdOf(event)
    if (owner !== await adSkippingOwner()) return null
    for (;;) {
      const now = Math.floor(Date.now() / 1000)
      const page = await db.send(new QueryCommand({
        TableName: recordings, ConsistentRead: true, Limit: 100,
        KeyConditionExpression: after ? 'listenerId = :owner AND episodeId > :after' : 'listenerId = :owner',
        FilterExpression: '#status = :ready AND #expires > :now AND #manifest.#version = :edited AND attribute_not_exists(correctionFor)',
        ProjectionExpression: 'listenerId, episodeId, #status, #expires, objectVersion, #manifest, correctionFor',
        ExpressionAttributeNames: { '#status': 'status', '#expires': 'expires', '#manifest': 'manifest', '#version': 'version' },
        ExpressionAttributeValues: {
          ':owner': { S: owner }, ':ready': { S: 'ready' }, ':now': { N: String(now) }, ':edited': { N: '2' },
          ...(after && { ':after': { S: after } }),
        },
      }))
      const matches = (page.Items ?? []).flatMap(row => marker(row, owner, now))
      const verified = await owned(db, episodes, owner, matches)
      if (owner !== await adSkippingOwner()) return null
      const live = verified.filter(item => item.expires > Date.now() / 1000)
      const last = page.LastEvaluatedKey
      if (!last || !Object.keys(last).length) return JSON.stringify({ episodes: live })
      if (live.length) return JSON.stringify({ episodes: live, next: live.at(-1)!.episodeId })
      // A whole page may be expired, legacy or no longer owned. Keep that
      // internal key private and continue until there is a usable marker.
      const cursor = last.episodeId?.S
      if (last.listenerId?.S !== owner || !cursor || (after && cursor <= after)) return null
      after = cursor
    }
  } catch {
    // Deny the entire result on malformed identity, unavailable gate or storage failure.
    return null
  }
}
