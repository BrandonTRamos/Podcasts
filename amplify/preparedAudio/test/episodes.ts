import assert from 'node:assert/strict'
import { BatchWriteItemCommand, PutItemCommand, type DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { marshall } from '@aws-sdk/util-dynamodb'
import type { StoredRecording } from '../audio'

// Exercise the real DynamoDB expressions with a sparse owner partition. A
// complete first page of legacy rows must not hide the next edited recording.
export async function verifyMarkers(db: DynamoDBClient, table: string, template: StoredRecording) {
  const { handler } = await import('../../functions/prepared-playback/handler')
  const id = (n: number) => 'zz-marker-' + String(n).padStart(3, '0')
  const { listenerId: owner, expires } = template
  const other = '22222222-2222-2222-2222-222222222222'
  const rows = Array.from({ length: 211 }, (_, n) => {
    const base = { ...template, episodeId: id(n) }
    if (n < 100) return { ...base, manifest: { ...base.manifest, version: 1 } }
    if (n === 103) return { ...base, status: 'correction', correctionFor: id(100) }
    if (n === 104) return { ...base, expires: 1 }
    if (n === 105) return { ...base, manifest: { ...base.manifest, timelineDigest: 'invalid' } }
    if (n === 106) return { ...base, listenerId: other }
    return base
  })
  for (let i = 0; i < rows.length; i += 25) {
    const batch = rows.slice(i, i + 25).map(row => ({ PutRequest: { Item: marshall(row) } }))
    const saved = await db.send(new BatchWriteItemCommand({ RequestItems: { [table]: batch } }))
    assert(!saved.UnprocessedItems?.[table]?.length)
  }
  const episode = (n: number, listenerId: string) => db.send(new PutItemCommand({
    TableName: 'Episodes', Item: marshall({ id: id(n), listenerId, enclosureUrl: 'private-url' }),
  }))
  for (const n of [1, 100, 103, 104, 105, 106, 185, 210]) await episode(n, owner)
  await episode(199, other)
  const list = (after: string, sub = owner) => handler({
    fieldName: 'preparedEpisodes', identity: { sub, claims: { sub } }, arguments: { after },
  })
  const marker = (n: number) => ({ episodeId: id(n), expires })
  const first = await list('zz-marker-')
  assert(first)
  const page = JSON.parse(first)
  assert.deepEqual(page, { episodes: [marker(100), marker(185)], next: id(185) })
  assert.equal(await list(page.next, other), null)
  const second = await list(page.next)
  assert(second)
  assert.deepEqual(JSON.parse(second), { episodes: [marker(210)] })
  await episode(210, other)
  assert.equal(await list(page.next), JSON.stringify({ episodes: [] }))
}
