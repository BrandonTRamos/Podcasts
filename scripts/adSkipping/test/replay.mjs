#!/usr/bin/env node
// Loopback harness only. Replay the app-server wire protocol over stdio.
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

const model = 'gpt-6.3-astra'
const replies = {
  initialize: {},
  'account/read': { account: { type: 'chatgpt' } },
  'model/list': { data: [{ model, inputModalities: ['audio'] }] },
  'thread/start': { model, modelProvider: 'openai', isolatedDynamicTools: true, thread: { id: 't' } },
  'turn/start': { turn: { id: 'one' } },
}
const send = packet => process.stdout.write(JSON.stringify(packet) + '\n')
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id } = JSON.parse(line)
  if (!id) continue
  send({ id, result: replies[method] })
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
