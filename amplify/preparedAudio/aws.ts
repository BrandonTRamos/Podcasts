import { GetItemCommand, PutItemCommand, type DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3ServiceException, type S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'
import type { AudioStorage, StoredRecording } from './audio.js'

export function awsAudioStorage({ s3, db, Bucket, TableName }: {
  s3: S3Client, db: DynamoDBClient, Bucket: string, TableName: string
}): AudioStorage {
  return {
    async upload(Key, Body, recording) {
      const header = Buffer.from(Body.subarray(0, 12)).toString('latin1')
      const format = header.startsWith('RIFF') && header.endsWith('WAVE') ? 'WAV'
        : header.slice(4, 8) === 'ftyp' ? 'M4A' : 'MP3'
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
      await db.send(new PutItemCommand({
        TableName, Item: marshall(row),
        ConditionExpression: 'attribute_not_exists(listenerId) OR (objectVersion = :version AND manifest = :manifest)',
        ExpressionAttributeValues: marshall({ ':version': row.objectVersion, ':manifest': row.manifest }),
      }))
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
