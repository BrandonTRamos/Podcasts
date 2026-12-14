import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb'
import type { Schema } from './resource'
import { subject } from './identity'

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}))
export type Model = 'Episode' | 'Podcast' | 'Category' | 'EpisodeState' | 'BookState' | 'SubscribeRequest'
export type Row<M extends Model> = Schema[M]['type'] & { revision?: string }

export function table(model: Model) {
  const name = process.env[`TABLE_${model}`]
  if (!name) throw new Error('No table access')
  return name
}

export async function read<M extends Model>(model: M, id: string): Promise<Row<M> | null> {
  if (!id?.trim()) return null
  const { Item } = await db.send(new GetCommand({ TableName: table(model), Key: { id }, ConsistentRead: true }))
  return Item as Row<M> ?? null
}

export async function owned<M extends Model>(model: M, owner: string, id: string) {
  const row = await read(model, id)
  return row?.owner === subject(owner) ? row : null
}

// Owner queries are eventually consistent. Dedupe and delete sweeps must see
// even writes whose index entries have not propagated yet.
export async function rows<M extends Model>(model: M, owner: string, match?: { feedUrl: string } | { podcastId: string }) {
  const result: Row<M>[] = []
  let cursor: Record<string, unknown> | undefined
  do {
    const base = { TableName: table(model), ExclusiveStartKey: cursor }
    const field = match && ('feedUrl' in match ? 'feedUrl' : 'podcastId')
    const page = match && field
      ? await db.send(new ScanCommand({
        ...base, ConsistentRead: true, FilterExpression: '#owner = :owner AND #field = :value',
        ExpressionAttributeNames: { '#owner': 'owner', '#field': field },
        ExpressionAttributeValues: { ':owner': subject(owner), ':value': 'feedUrl' in match ? match.feedUrl : match.podcastId },
      }))
      : await db.send(new QueryCommand({
        ...base, IndexName: 'byOwner', KeyConditionExpression: '#owner = :owner',
        ExpressionAttributeNames: { '#owner': 'owner' }, ExpressionAttributeValues: { ':owner': subject(owner) },
      }))
    for (const item of page.Items ?? []) if (item.owner === owner) result.push(item as Row<M>)
    cursor = page.LastEvaluatedKey
  } while (cursor)
  return result
}
