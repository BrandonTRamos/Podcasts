import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { supervise } from './child.ts'
import type { Server } from './astra.ts'

export class Throttled extends Error {}
export class Transient extends Error {}

// RPC errors can wrap provider errors in data. Never log either. Prefer
// structured HTTP status over broad transport names or numbers in prose.
export function checkProvider(error: unknown, retrying = false) {
  if (!error) return
  const detail = JSON.stringify(error)
  const status = Number(/"(?:httpStatusCode|statusCode|code)":(\d{3})\b/.exec(detail)?.[1]
    ?? /\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?: code)?)[: ]+(\d{3})\b/i.exec(detail)?.[1])
  if (status === 429 || /usageLimitExceeded|rateLimitExceeded|sessionBudgetExceeded|serverOverloaded|rate.limit|too many requests|\b429\b/i
    .test(detail)) throw new Throttled()
  if (retrying) return
  const transient = status ? status === 408 || (status >= 500 && status < 600)
    : /httpConnectionFailed|responseStreamConnectionFailed|responseStreamDisconnected|responseTooManyFailedAttempts|internalServerError|temporarily unavailable|timed? ?out|ECONNRESET/i.test(detail)
  if (transient) throw new Transient('Temporary provider failure')
}

interface Packet {
  id?: number
  method?: string
  result?: unknown
  error?: unknown
  params?: {
    threadId: string
    turnId?: string
    item?: { type: string, text?: string, phase?: string }
    error?: unknown
    willRetry?: boolean
    tokenUsage?: { total?: { totalTokens?: number } }
    turn?: { id: string, status: string, error?: unknown }
  }
}

// A private stdio connection with at most one request or turn in flight.
// Never forward the worker's environment, server logs, or raw RPC errors.
export async function connectCodex(recordTokens?: (count: number) => void, signal?: AbortSignal): Promise<Server> {
  signal?.throwIfAborted()
  const { PATH, HOME, CODEX_HOME } = process.env
  const child = spawn('codex', [
    'app-server', '--forced-login-method', 'chatgpt', '-c', 'model_provider="openai"',
  ], { env: { PATH, HOME, CODEX_HOME }, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  const packets = lines[Symbol.asyncIterator]()
  let id = 0

  const { stop, closed } = supervise(child, signal)
  // Forced pipe destruction need not emit an end event to readline.
  child.once('close', () => lines.close())
  function close() {
    lines.close()
    child.stdin.destroy()
    stop()
    return closed
  }
  child.once('error', stop)
  child.stdin.once('error', stop)

  async function receive<T>(accept: (packet: Packet) => T | undefined, timeout: number) {
    const timer = setTimeout(stop, timeout)
    try {
      for (;;) {
        const line = await packets.next()
        if (line.done) throw new Transient('Codex app-server unavailable or timed out')
        let packet: Packet
        try {
          packet = JSON.parse(line.value)
        } catch {
          throw new Error('Invalid Codex app-server response')
        }
        if (packet.method && packet.id !== undefined) throw new Error('Unexpected Codex server request')
        const value = accept(packet)
        if (value !== undefined) return value
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async function request(method: string, params: object) {
    child.stdin.write(JSON.stringify({ id: ++id, method, params }) + '\n')
    return receive(packet => {
      if (packet.id !== id) return
      checkProvider(packet.error)
      if (packet.error || packet.result === undefined) throw new Error('Codex failed ' + method)
      return packet.result
    }, 60_000)
  }

  async function readTurn(threadId: string, turnId: string) {
    let answer: string | undefined
    let tokens: number | undefined
    return receive(({ method, params }) => {
      if (params?.threadId !== threadId) return
      if (method === 'error' && params.turnId === turnId) checkProvider(params.error, params.willRetry)
      if (method === 'thread/tokenUsage/updated' && params.turnId === turnId) {
        const total = params.tokenUsage?.total?.totalTokens
        if (total !== undefined && Number.isSafeInteger(total) && total >= 0) tokens = total
      }
      if (method === 'item/completed' && params.turnId === turnId
        && params.item?.type === 'agentMessage' && params.item.phase !== 'commentary') {
        answer = params.item.text
      }
      if (method === 'turn/completed' && params.turn?.id === turnId) {
        checkProvider(params.turn.error)
        if (params.turn.status !== 'completed' || !answer) throw new Error('Incomplete Astra audio turn')
        return answer
      }
    }, 10 * 60_000).finally(() => {
      // Each clip has its own thread. Updates within a turn are cumulative.
      if (tokens !== undefined) recordTokens?.(tokens)
    })
  }

  try {
    await request('initialize', {
      clientInfo: { name: 'tincan_audio', version: '1' },
      capabilities: { experimentalApi: true },
    })
    child.stdin.write('{"method":"initialized"}\n')
    return { request, readTurn, close }
  } catch (error) {
    await close()
    throw error
  }
}
