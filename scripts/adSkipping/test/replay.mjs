#!/usr/bin/env node
// Loopback harness only. Replay the app-server wire protocol over stdio.
import { appendFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

import { request } from './astra.ts'
const send = packet => process.stdout.write(JSON.stringify(packet) + '\n')
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id } = JSON.parse(line)
  if (!id) continue
  if (method === 'turn/start' && existsSync(process.env.HOME + '/hold')) {
    appendFileSync(process.env.HOME + '/children', process.pid + '\n')
    send({ id, result: await request(method) })
    continue
  }
  send({ id, result: method === 'initialize' ? {} : await request(method) })
  if (method !== 'turn/start') continue
  const notify = (method, fields) => send({ method, params: { threadId: 't', turnId: 'one', ...fields } })
  notify('thread/tokenUsage/updated', { tokenUsage: { total: { totalTokens: 33 } } })
  if (existsSync(process.env.HOME + '/limit')) {
    notify('turn/completed', { turn: { id: 'one', status: 'failed',
      error: { codexErrorInfo: 'usageLimitExceeded', message: 'private-error' } } })
  } else {
    notify('item/completed', { item: { type: 'agentMessage', text: '{"complete":true,"candidates":[]}' } })
    notify('turn/completed', { turn: { id: 'one', status: 'completed' } })
  }
}
