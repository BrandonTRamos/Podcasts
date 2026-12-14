import { ScanCommand } from '@aws-sdk/lib-dynamodb'
import { db, table } from '../../data/tables'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createRefreshFeedsHandler } from '../../feeds/refreshFeeds'

/** No AppSync binding. The scheduler may enumerate IDs, never reuse a listener's store. */
export async function handler() {
  let cursor: Record<string, unknown> | undefined
  let failures = 0
  do {
    const page = await db.send(new ScanCommand({
      TableName: table('Podcast'), ExclusiveStartKey: cursor, ProjectionExpression: 'id, #owner',
      ExpressionAttributeNames: { '#owner': 'owner' },
    }))
    const waiting = page.Items ?? []
    async function worker() {
      for (let row = waiting.shift(); row; row = waiting.shift()) {
        try {
          const store = amplifyFeedStore(row.owner)
          await createRefreshFeedsHandler({ store, episodeLimit: Number(process.env.EPISODE_LIMIT) })({ arguments: { podcastId: row.id } })
        } catch {
          failures++
        }
      }
    }
    await Promise.all(Array.from({ length: 5 }, worker))
    cursor = page.LastEvaluatedKey
  } while (cursor)
  if (failures) throw new Error('Some feeds could not be refreshed')
}
