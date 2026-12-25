import { publicationGate } from '../data/adSkipping.js'
import { GetItemCommand, TransactWriteItemsCommand, type DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3ServiceException, type S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'
import type { AudioStorage, StoredRecording } from './audio.js'

function recordingFormat(body: Uint8Array) {
  const header = Buffer.from(body.subarray(0, 12)).toString('latin1')
  if (header.startsWith('RIFF') && header.endsWith('WAVE')) return 'WAV'
  if (header.slice(4, 8) === 'ftyp') return 'M4A'
  // ID3 tags can also precede AAC. Require an MPEG Layer III frame after the tag.
  let offset = 0
  if (header.startsWith('ID3')) {
    for (const byte of body.subarray(6, 10)) offset = offset * 128 + (byte & 127)
    offset += 10
  }
  const flags = body[offset + 1]
  if (body[offset] === 0xff && (flags & 0xe6) === 0xe2 && (flags & 0x18) !== 8) return 'MP3'
  throw new Error('Unsupported audio format')
}

export function awsAudioStorage({ s3, db, Bucket, TableName }: {
  s3: S3Client, db: DynamoDBClient, Bucket: string, TableName: string
}): AudioStorage {
  return {
    async upload(Key, Body, recording) {
      const format = recordingFormat(Body)
      try {
        await s3.send(new PutObjectCommand({
          Bucket, Key, Body, StorageClass: 'STANDARD', IfNoneMatch: '*',
          ChecksumAlgorithm: 'SHA256', ChecksumSHA256: Buffer.from(recording.digest, 'hex').toString('base64'),
          Metadata: { format, recording: recording.recordingId, duration: String(recording.durationSeconds) },
        }))
      } catch (error) {
        // An interrupted attempt may have left this key. Verify it just like a new upload.
        if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412)) throw error
      }
    },

    async inspect(Key) {
      let head
      try {
        head = await s3.send(new HeadObjectCommand({ Bucket, Key, ChecksumMode: 'ENABLED' }))
      } catch (error) {
        // Without ListBucket, S3 can return 403 for a missing key.
        if (error instanceof S3ServiceException && [403, 404].includes(error.$metadata.httpStatusCode ?? 0)) return undefined
        throw error
      }
      if (!head.VersionId || head.VersionId === 'null' || !head.LastModified || !head.ChecksumSHA256 ||
          !head.Metadata?.recording || !head.ContentLength) return undefined
      return {
        format: head.Metadata.format, version: head.VersionId, created: head.LastModified.getTime(), size: head.ContentLength,
        recordingId: head.Metadata.recording, durationSeconds: Number(head.Metadata.duration),
        digest: Buffer.from(head.ChecksumSHA256, 'base64').toString('hex'),
      }
    },

    async save(row) {
      // An identical acknowledgement retry is safe. No changed manifest,
      // version or lifetime may replace a pinned result.
      await db.send(new TransactWriteItemsCommand({ TransactItems: [
        { ConditionCheck: publicationGate(row.listenerId) },
        { Put: {
          TableName, Item: marshall(row),
          ConditionExpression: 'attribute_not_exists(listenerId) OR (objectVersion = :version AND manifest = :manifest AND expires = :expires)',
          ExpressionAttributeValues: marshall({
            ':version': row.objectVersion, ':manifest': row.manifest, ':expires': row.expires,
          }),
        } },
      ] }))
    },

    async read(listenerId, episodeId) {
      const { Item } = await db.send(new GetItemCommand({
        TableName, Key: marshall({ listenerId, episodeId }), ConsistentRead: true,
      }))
      return Item ? unmarshall(Item) as StoredRecording : undefined
    },

    sign(Key, VersionId, expiresIn, signingDate) {
      return getSignedUrl(s3, new GetObjectCommand({ Bucket, Key, VersionId }), { expiresIn, signingDate })
    },
  }
}
