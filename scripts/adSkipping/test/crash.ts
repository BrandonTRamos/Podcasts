import assert from 'node:assert/strict'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { runSchedule } from '../worker.ts'

assert.match(process.env.AWS_ENDPOINT_URL ?? '', /^http:\/\/127\.0\.0\.1:\d+$/)
const model = 'gpt-6.3-astra'
await runSchedule(JSON.parse(process.argv[2]), {
  db: new DynamoDBClient({}), s3: new S3Client({ forcePathStyle: true }),
  now: () => Number(process.argv[3]), resolve: async () => '127.0.0.1',
  connect: () => ({
    async request(method) {
      if (method === 'account/read') return { account: { type: 'chatgpt' } }
      if (method === 'model/list') return { data: [{ model, inputModalities: ['audio'] }] }
      if (method === 'thread/start') return { model, modelProvider: 'openai', isolatedDynamicTools: true, thread: { id: 't' } }
      return { turn: { id: 'one' } }
    },
    async readTurn() { process.exit(77) },
    close() {},
  }),
})
