import { spawn } from 'node:child_process'
import { supervise } from './child.ts'
import { lookup } from 'node:dns/promises'
import { createWriteStream } from 'node:fs'
import { get as http, type IncomingMessage } from 'node:http'
import { get as https } from 'node:https'
import { pipeline } from 'node:stream/promises'

async function publicAddress(host: string) {
  const { address } = await lookup(host, { family: 4 })
  const [a, b] = address.split('.').map(Number)
  if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))) throw new Error('Non-public host')
  return address
}

export class PublisherThrottled extends Error {}

const redirects = [301, 302, 303, 307, 308]

// Resolve and pin each hop separately. A publisher cannot redirect into the local network.
export async function download(raw: string, path: string, method: 'ordinary' | 'curl', resolve = publicAddress, signal?: AbortSignal) {
  let url = new URL(raw)
  for (let hop = 0; hop <= 8; hop++) {
    signal?.throwIfAborted()
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || !/^[a-z0-9.-]+$/i.test(url.hostname)) throw new Error('Invalid source')
    url.hash = ''
    const address = await resolve(url.hostname)
    const next = await (method === 'curl' ? curl : ordinary)(url, address, path, signal)
    if (!next) return path
    url = new URL(next, url)
  }
  throw new Error('Too many redirects')
}

async function ordinary(url: URL, address: string, path: string, signal?: AbortSignal) {
  const get = url.protocol === 'https:' ? https : http
  const response = await new Promise<IncomingMessage>((accept, reject) => {
    get(url, {
      agent: false, family: 4, lookup: (_, _options, callback) => callback(null, address, 4),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(600_000)]) : AbortSignal.timeout(600_000),
    }, accept).on('error', reject)
  })
  if (response.statusCode !== 200 || response.headers['content-range']) {
    response.destroy()
    if (response.statusCode === 429) throw new PublisherThrottled()
    if (redirects.includes(response.statusCode ?? 0) && response.headers.location) return response.headers.location
    throw new Error('Incomplete source')
  }
  await pipeline(response, createWriteStream(path), { signal })
}

async function curl(url: URL, address: string, path: string, signal?: AbortSignal) {
  // Keep enclosure credentials out of argv, logs, proxy settings and .curlrc.
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  const result = await new Promise<string>((accept, reject) => {
    const child = spawn('curl', [
      '-q', '--silent', '--globoff', '--max-time', '600', '--proto', '=http,https',
      '--resolve', url.hostname + ':' + port + ':' + address, '--output', path,
      '--write-out', '%{response_code}\\n%{redirect_url}\\n%header{content-range}', '--config', '-',
    ], { env: { PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'ignore'] })
    const { stop } = supervise(child, signal)
    let failed = false
    const fail = () => { failed = true; stop() }
    let output = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
    child.once('error', fail)
    child.stdin.once('error', fail)
    child.once('close', code => !failed && !signal?.aborted && code === 0 ? accept(output) : reject(new Error('Download failed')))
    child.stdin.end('url = ' + JSON.stringify(url.href) + '\n')
  })
  const [status, location, range] = result.split('\n')
  if (status === '429') throw new PublisherThrottled()
  if (redirects.includes(Number(status)) && location) return location
  if (status !== '200' || range) throw new Error('Incomplete recording')
}
