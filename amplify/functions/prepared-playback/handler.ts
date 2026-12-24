import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { adSkippingEligible } from '../../data/adSkipping'
import type { ListenerEvent } from '../../data/listener'
import { createPreparedAudio, type PinnedRecording } from '../../preparedAudio/audio'
import { awsAudioStorage } from '../../preparedAudio/aws'

const db = new DynamoDBClient({})
const s3 = new S3Client({})
type Request = ListenerEvent & { arguments: { episodeId: string } & Partial<PinnedRecording> }

/** One authenticated lookup returns both metadata and access. No separate manifest endpoint. */
export async function handler(event: Request) {
  const { PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName, PLAYBACK_EPISODES_TABLE: episodes } = process.env
  if (!Bucket || !TableName || !episodes) return null
  const { episodeId, recordingId, digest, objectVersion } = event.arguments
  let pin: PinnedRecording | undefined
  if (recordingId !== undefined || digest !== undefined || objectVersion !== undefined) {
    if (!recordingId || !digest || !objectVersion) return null
    pin = { recordingId, digest, objectVersion }
  }
  const audio = createPreparedAudio(awsAudioStorage({ db, s3, Bucket, TableName }), async id => {
    const { Item } = await db.send(new GetItemCommand({
      TableName: episodes, Key: { id: { S: id } }, ConsistentRead: true, ProjectionExpression: 'listenerId',
    }))
    return { listenerId: Item?.listenerId?.S }
  }, adSkippingEligible)
  try {
    const grant = await audio.grant(event, episodeId, pin)
    return grant ? JSON.stringify(grant) : null
  } catch {
    // A failed private lookup is ordinary playback. Never surface AWS request details.
    return null
  }
}
