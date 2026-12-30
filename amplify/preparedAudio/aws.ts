import { publicationGate } from '../data/adSkipping.js'
import { GetItemCommand, TransactWriteItemsCommand, type DynamoDBClient, type ConditionCheck } from '@aws-sdk/client-dynamodb'
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3ServiceException, type PutObjectCommandInput, type S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'
import type { AudioStorage, StoredRecording } from './audio.js'
import { recordingHeader } from './format.js'
import { maxTimelineBytes } from './timeline.js'

export function awsAudioStorage({ s3, db, Bucket, TableName, checks }: {
  s3: S3Client, db: DynamoDBClient, Bucket: string, TableName: string, checks?: () => ConditionCheck[]
}): AudioStorage {
  async function put(Key: string, Body: Uint8Array, digest: string, extra: Pick<PutObjectCommandInput, 'Metadata' | 'ContentType'>) {
    try {
      await s3.send(new PutObjectCommand({
        Bucket, Key, Body, StorageClass: 'STANDARD', IfNoneMatch: '*',
        ChecksumAlgorithm: 'SHA256', ChecksumSHA256: Buffer.from(digest, 'hex').toString('base64'),
        ...extra,
      }))
    } catch (error) {
      // An interrupted attempt may have left this key. Verify it just like a new upload.
      if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412)) throw error
    }
  }

  return {
    async upload(Key, Body, recording) {
      // Validate the uploaded bytes independently, even for a caller supplying a label.
      const header = await recordingHeader(async offset => Buffer.from(Body.subarray(offset, offset + 4096)))
      const format = recording.format ?? header.format
      if (format !== header.format) throw new Error('Unsupported audio format')
      await put(Key, Body, recording.digest, {
        Metadata: { format, recording: recording.recordingId, duration: String(recording.durationSeconds) },
      })
    },

    uploadTimeline(Key, Body, digest) {
      return put(Key, Body, digest, { ContentType: 'application/json' })
    },

    async readTimeline(Key) {
      try {
        // One extra byte distinguishes an oversized object from an exact fit.
        const result = await s3.send(new GetObjectCommand({ Bucket, Key, Range: 'bytes=0-' + maxTimelineBytes }))
        return await result.Body?.transformToByteArray()
      } catch (error) {
        if (error instanceof S3ServiceException && [403, 404, 416].includes(error.$metadata.httpStatusCode ?? 0)) return undefined
        throw error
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
      // Only original publication permits an identical acknowledgement retry.
      const condition = row.status === 'correction'
        ? { ConditionExpression: 'attribute_not_exists(listenerId)' }
        : {
          ConditionExpression: 'attribute_not_exists(listenerId) OR (#status = :ready AND objectVersion = :version AND manifest = :manifest AND expires = :expires)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: marshall({
            ':ready': 'ready', ':version': row.objectVersion, ':manifest': row.manifest, ':expires': row.expires,
          }),
        }
      await db.send(new TransactWriteItemsCommand({ TransactItems: [
        { ConditionCheck: publicationGate(row.listenerId) },
        ...(checks?.() ?? []).map(ConditionCheck => ({ ConditionCheck })),
        { Put: { TableName, Item: marshall(row), ...condition } },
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
