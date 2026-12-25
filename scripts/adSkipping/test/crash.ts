import assert from 'node:assert/strict'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { runSchedule } from '../worker.ts'
import { request as sessionReply } from './astra.ts'

assert.match(process.env.AWS_ENDPOINT_URL ?? '', /^http:\/\/127\.0\.0\.1:\d+$/)
await runSchedule(JSON.parse(process.argv[2]), {
  db: new DynamoDBClient({}), s3: new S3Client({ forcePathStyle: true }),
  now: () => Number(process.argv[3]), resolve: async () => '127.0.0.1',
  connect: () => ({
    request: (method: string) => sessionReply(method),
    async readTurn() { process.exit(77) },
    close() {},
  }),
})
