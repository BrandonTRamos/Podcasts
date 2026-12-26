import { createHash } from 'node:crypto'
import { recordingHeader } from './format.js'

interface Source {
  digest: string
  version: string
  size: number
  durationSeconds: number
  format?: string
}

type Index = { rate: number, tagged: boolean, packets: number, offsets: number[] }
export type StoredIndex = Index & { checksum: string }

// Cover the ordered fields explicitly. DynamoDB need not preserve map key order.
function checksum({ digest, version, size }: Source, { rate, tagged, packets, offsets }: Index) {
  return createHash('sha256').update(JSON.stringify([digest, version, size, rate, tagged, packets, offsets])).digest('hex')
}

const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const rates = [44100, 48000, 32000]
const maxEntries = 16384

/** Count complete MPEG-1 Layer III frames in the verified original. A byte
 * estimate, a resync after junk, or a partial index must never authorize cuts. */
export async function indexMP3(bytes: Uint8Array, source: Source): Promise<StoredIndex | undefined> {
  if (source.format !== 'MP3' || source.durationSeconds <= 90 || bytes.length !== source.size) return
  const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const first = await recordingHeader(async offset => body.subarray(offset, offset + 4096)).catch(() => undefined)
  if (first?.format !== 'MP3') return
  let pos = first.offset
  const rate = rates[(body[pos + 2] >> 2) & 3]
  if (!rate) return
  const tag = pos + ((body[pos + 3] & 0xc0) === 0xc0 ? 21 : 36)
  const tagged = ['Xing', 'Info'].includes(body.toString('latin1', tag, tag + 4))
  let packets = 0
  const offsets: number[] = []
  while (pos + 4 <= body.length) {
    if (body.length - pos === 128 && body.toString('latin1', pos, pos + 3) === 'TAG') { pos += 128; break }
    const flags = body[pos + 2]
    const kbps = bitrates[flags >> 4]
    if (body[pos] !== 0xff || (body[pos + 1] & 0xfe) !== 0xfa || !kbps || rates[(flags >> 2) & 3] !== rate) return
    if (!tagged || pos !== first.offset) {
      if (packets % 64 === 0) offsets.push(pos)
      if (offsets.length > maxEntries) return
      packets++
    }
    pos += Math.floor(144000 * kbps / rate) + ((flags >> 1) & 1)
  }
  if (pos !== body.length || !packets) return
  if (tagged) {
    // The player also requires a matching gapless clock for tagged files.
    if (!(body[tag + 7] & 1) || body.readUInt32BE(tag + 8) !== packets) return
  } else if (Math.abs(packets * 1152 / rate - source.durationSeconds) > 1 / 16000 + 1 / rate) return
  const index = { rate, tagged, packets, offsets }
  return { ...index, checksum: checksum(source, index) }
}

export function playbackIndex(source: Source, stored?: StoredIndex): Index | undefined {
  if (!stored || source.format !== 'MP3') return
  const { rate, tagged, packets, offsets } = stored
  if (!rates.includes(rate) || typeof tagged !== 'boolean' || !Number.isSafeInteger(packets) || packets <= 0
    || !Array.isArray(offsets) || offsets.length > maxEntries || offsets.length !== Math.ceil(packets / 64)
    || offsets.some((n, i) => !Number.isSafeInteger(n) || n < 0 || n >= source.size || (i && n <= offsets[i - 1]))
    || stored.checksum !== checksum(source, stored)) return
  return { rate, tagged, packets, offsets }
}
