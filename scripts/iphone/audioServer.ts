// Stands in for the podcasts' audio files during a simulator run (the spec's
// "The audio stand-in"). It serves a folder's files, whole or by byte range,
// as Apple's player and the downloader ask for them, on the machine's own
// address only. It prints the address it listens on. When it is ended
// (SIGTERM or SIGINT), it writes its record to <record file>, for the job to
// keep.
//
//   node scripts/iphone/audioServer.ts <folder> <record file>
//
// A flow orders it, and reads what was asked of it, under /.audio-server/,
// which no file's name can reach (files are served from the folder itself,
// and never one whose name starts with a dot):
//
//   POST   /.audio-server/stop    from then on, each ask for a file is closed
//                                 without an answer, and answers in progress
//                                 are cut off. Orders are still answered.
//   POST   /.audio-server/start   answers again
//   GET    /.audio-server/record  each ask for a file, as JSON (see `Ask`)
//   DELETE /.audio-server/record  empties it
import { createReadStream, statSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { extname, join } from 'node:path'

const [folder, recordFile] = process.argv.slice(2)
if (!folder || !recordFile || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
  console.error('usage: node scripts/iphone/audioServer.ts <folder> <record file>')
  process.exit(2)
}

/** Types that Apple's player accepts, by the file's ending. */
const TYPES: Record<string, string> = {
  '.m4a': 'audio/mp4',
  '.m4b': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.caf': 'audio/x-caf',
}

/** Where a flow orders the server and reads its record. */
const CONTROL = '/.audio-server/'

/** One ask for a file. */
interface Ask {
  /** When it came, as an ISO time. */
  at: string
  method: string
  /** The path asked for, without its leading slash, as sent. */
  file: string
  /** The `Range` header, as sent. */
  range: string | null
  /** 'stopped': it came while stopped, and was closed without an answer. 'cut off': the server was stopped while answering. */
  outcome: 'answered' | 'stopped' | 'cut off'
  /** The answer's status, if one was begun. */
  status?: number
}

const record: Ask[] = []
let stopped = false
/** Answers being sent, to cut off on an order to stop. */
const inProgress = new Map<ServerResponse, Ask>()

/**
 * The path of the file asked for, if the folder has it. Only the folder's own
 * files are served: no folders, nothing beside it, and no name that starts
 * with a dot.
 */
function fileAt(pathname: string): { path: string; size: number; modified: Date } | undefined {
  let name: string
  try {
    name = decodeURIComponent(pathname.slice(1))
  } catch {
    return undefined
  }
  if (name === '' || name.startsWith('.') || /[/\\]/.test(name)) return undefined
  const path = join(folder, name)
  const found = statSync(path, { throwIfNoEntry: false })
  return found?.isFile() ? { path, size: found.size, modified: found.mtime } : undefined
}

/**
 * The bytes asked for, first to last; 'whole' for no range, or for one this
 * server ignores, as RFC 9110 allows (several ranges, or a malformed one);
 * 'unsatisfiable' for one that starts past the end.
 */
function rangeOf(header: string | undefined, size: number): { first: number; last: number } | 'whole' | 'unsatisfiable' {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!asked || (asked[1] === '' && asked[2] === '')) return 'whole'
  if (asked[1] === '') {
    const count = Number(asked[2])
    return count === 0 || size === 0 ? 'unsatisfiable' : { first: Math.max(size - count, 0), last: size - 1 }
  }
  const first = Number(asked[1])
  if (asked[2] !== '' && Number(asked[2]) < first) return 'whole'
  if (first >= size) return 'unsatisfiable'
  return { first, last: asked[2] === '' ? size - 1 : Math.min(Number(asked[2]), size - 1) }
}

function plain(response: ServerResponse, status: number, headers: Record<string, string> = {}) {
  response.writeHead(status, { 'Content-Type': 'text/plain', ...headers })
  response.end(`${status}\n`)
}

function done(response: ServerResponse) {
  response.writeHead(204)
  response.end()
}

function control(order: string, method: string, response: ServerResponse) {
  if (order === 'record' && method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    return response.end(JSON.stringify(record))
  }
  if (order === 'record' && method === 'DELETE') {
    record.length = 0
    return done(response)
  }
  if (order === 'stop' && method === 'POST') {
    stopped = true
    for (const [answer, ask] of inProgress) {
      ask.outcome = 'cut off'
      answer.destroy()
    }
    return done(response)
  }
  if (order === 'start' && method === 'POST') {
    stopped = false
    return done(response)
  }
  plain(response, 404)
}

const server = createServer((request, response) => {
  const method = request.method ?? 'GET'
  const { pathname } = new URL(request.url ?? '/', 'http://localhost')
  if (pathname.startsWith(CONTROL)) return control(pathname.slice(CONTROL.length), method, response)

  const ask: Ask = { at: new Date().toISOString(), method, file: pathname.slice(1), range: request.headers.range ?? null, outcome: 'answered' }
  record.push(ask)
  if (stopped) {
    ask.outcome = 'stopped'
    return request.socket.destroy()
  }
  const answer = (status: number) => (ask.status = status)

  if (method !== 'GET' && method !== 'HEAD') return plain(response, answer(405), { Allow: 'GET, HEAD' })
  const file = fileAt(pathname)
  if (!file) return plain(response, answer(404))
  const { path, size, modified } = file
  // What iOS needs to resume a download: the file is the one it began.
  const version = { ETag: `"${size.toString(16)}-${Math.floor(modified.getTime()).toString(16)}"`, 'Last-Modified': modified.toUTCString() }
  const ifRange = request.headers['if-range']
  const sameFile = ifRange === undefined || ifRange === version.ETag || ifRange === version['Last-Modified']
  const range = sameFile ? rangeOf(request.headers.range, size) : 'whole'
  if (range === 'unsatisfiable') return plain(response, answer(416), { 'Content-Range': `bytes */${size}` })
  const { first, last } = range === 'whole' ? { first: 0, last: size - 1 } : range
  response.writeHead(answer(range === 'whole' ? 200 : 206), {
    'Accept-Ranges': 'bytes',
    ...version,
    'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': last - first + 1,
    ...(range !== 'whole' && { 'Content-Range': `bytes ${first}-${last}/${size}` }),
  })
  if (method === 'HEAD' || size === 0) return response.end()
  inProgress.set(response, ask)
  for (const end of ['finish', 'close']) response.on(end, () => inProgress.delete(response))
  createReadStream(path, { start: first, end: last }).pipe(response)
})

server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  console.log(`audio server listening on http://127.0.0.1:${address.port}`)
})

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    writeFileSync(recordFile, `${JSON.stringify(record, null, 2)}\n`)
    process.exit(0)
  })
}
