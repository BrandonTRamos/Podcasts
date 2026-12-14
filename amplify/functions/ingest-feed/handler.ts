import { abandoned } from '../../data/subscribeDeadline'
import { read } from '../../data/tables'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createIngestFeedHandler, type SubscribeRequestStreamEvent } from '../../feeds/ingestFeed'

const episodeLimit = Number(process.env.FIRST_INGEST_EPISODE_LIMIT)
if (!Number.isInteger(episodeLimit) || episodeLimit < 1) throw new Error('Invalid ingest limit')

export async function handler(event: SubscribeRequestStreamEvent) {
  for (const record of event.Records) {
    const id = record.dynamodb?.Keys?.id?.S
    if (record.eventName !== 'INSERT' || !id) continue
    const request = await read('SubscribeRequest', id)
    // A delayed INSERT must not run a replacement job in the same slot.
    if (!request?.attempt || request.attempt !== record.dynamodb?.NewImage?.attempt?.S) continue
    if (request.expiresAt <= Date.now() / 1000 || (request.status === 'pending' && abandoned(request))) continue
    const store = amplifyFeedStore(request.owner, request.attempt)
    await createIngestFeedHandler({ store, episodeLimit })({ Records: [record] })
  }
}
