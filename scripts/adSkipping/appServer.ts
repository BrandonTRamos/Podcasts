import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Server } from './astra.ts'

interface Packet {
  id?: number
  method?: string
  result?: unknown
  error?: unknown
  params?: {
    threadId: string
    turnId?: string
    item?: { type: string, text?: string, phase?: string }
    turn?: { id: string, status: string }
  }
}

// A private stdio connection with at most one request or turn in flight.
// Never forward the worker's environment, server logs, or raw RPC errors.
export async function connectCodex(): Promise<Server> {
  const { PATH, HOME, CODEX_HOME } = process.env
  const child = spawn('codex', [
    'app-server', '--forced-login-method', 'chatgpt', '-c', 'model_provider="openai"',
  ], { env: { PATH, HOME, CODEX_HOME }, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  const packets = lines[Symbol.asyncIterator]()
  let id = 0

  function close() {
    lines.close()
    child.stdin.destroy()
    child.kill()
  }
  child.once('error', close)
  child.stdin.once('error', close)

  async function receive<T>(accept: (packet: Packet) => T | undefined, timeout: number) {
    const timer = setTimeout(close, timeout)
    try {
      for (;;) {
        const line = await packets.next()
        if (line.done) throw new Error('Codex app-server unavailable or timed out')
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
      if (packet.error || packet.result === undefined) throw new Error('Codex failed ' + method)
      return packet.result
    }, 60_000)
  }

  async function readTurn(threadId: string, turnId: string) {
    let answer: string | undefined
    return receive(({ method, params }) => {
      if (params?.threadId !== threadId) return
      if (method === 'item/completed' && params.turnId === turnId
        && params.item?.type === 'agentMessage' && params.item.phase !== 'commentary') {
        answer = params.item.text
      }
      if (method === 'turn/completed' && params.turn?.id === turnId) {
        if (params.turn.status !== 'completed' || !answer) throw new Error('Incomplete Astra audio turn')
        return answer
      }
    }, 10 * 60_000)
  }

  try {
    await request('initialize', {
      clientInfo: { name: 'tincan_audio', version: '1' },
      capabilities: { experimentalApi: true },
    })
    child.stdin.write('{"method":"initialized"}\n')
    return { request, readTurn, close }
  } catch (error) {
    close()
    throw error
  }
}
