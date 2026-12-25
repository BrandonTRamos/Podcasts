import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { adSkippingOwner } from '../../data/adSkipping'
import type { ListenerEvent } from '../../data/listener'
import { createPreparedAudio, type PinnedRecording } from '../../preparedAudio/audio'
import { awsAudioStorage } from '../../preparedAudio/aws'

const db = new DynamoDBClient({})
const s3 = new S3Client({})
type PinArguments = { [K in keyof PinnedRecording]?: string | null }
type Request = ListenerEvent & { arguments: { episodeId: string } & PinArguments }
type Failure = 'identity-error' | 'gate-error' | 'episode-error' | 'recording-error'
type Denial = 'gate-off' | 'gate-denied' | 'unavailable'
type Outcome = Failure | Denial | 'config-error' | 'invalid-pin' | 'granted-skips' | 'granted-no-skips'

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** One authenticated lookup returns both metadata and access. No separate manifest endpoint. */
export async function handler(event: Request) {
  const { episodeId, recordingId, digest, objectVersion } = event.arguments
  // An initial query may carry explicit nulls. Any supplied value requires a complete pin.
  const fields = [recordingId, digest, objectVersion]
  const mode = fields.some(value => value != null) ? 'renewal' : fields.includes(null) ? 'initial-null' : 'initial-omitted'
  function finish(outcome: Outcome, result: string | null = null) {
    // Only fixed categories. Never log arguments, identity, signed grants or AWS errors.
    console.info(`prepared-playback ${mode} ${outcome}`)
    return result
  }

  const { PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName, PLAYBACK_EPISODES_TABLE: episodes } = process.env
  if (!Bucket || !TableName || !episodes || !process.env.AD_SKIPPING_GATE_TABLE) return finish('config-error')
  let pin: PinnedRecording | undefined
  if (mode === 'renewal') {
    if (!nonempty(recordingId) || !nonempty(digest) || !nonempty(objectVersion)) return finish('invalid-pin')
    pin = { recordingId, digest, objectVersion }
  }

  let failure: Failure = 'identity-error'
  let denial: Denial = 'unavailable'
  const audio = createPreparedAudio(awsAudioStorage({ db, s3, Bucket, TableName }), async id => {
    failure = 'episode-error'
    const { Item } = await db.send(new GetItemCommand({
      TableName: episodes, Key: { id: { S: id } }, ConsistentRead: true, ProjectionExpression: 'listenerId',
    }))
    failure = 'recording-error'
    return { listenerId: Item?.listenerId?.S }
  }, async subject => {
    failure = 'gate-error'
    const owner = await adSkippingOwner()
    if (owner === subject) return true
    denial = owner ? 'gate-denied' : 'gate-off'
    return false
  })
  try {
    const grant = await audio.grant(event, episodeId, pin)
    if (!grant) return finish(denial)
    return finish(grant.intervals.length ? 'granted-skips' : 'granted-no-skips', JSON.stringify(grant))
  } catch {
    return finish(failure)
  }
}
