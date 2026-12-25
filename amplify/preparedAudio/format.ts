export type AudioFormat = 'MP3' | 'WAV' | 'M4A'

// The worker reads from a file before analysis. Direct publishers have the
// bytes in memory. Both need the same first MPEG frame for tagged recordings.
export async function recordingHeader(read: (offset: number) => Promise<Buffer>) {
  let offset = 0
  let header = await read(offset)
  if (header.toString('latin1', 0, 4) === 'RIFF' && header.toString('latin1', 8, 12) === 'WAVE') {
    return { format: 'WAV', offset, header } as const
  }
  if (header.toString('latin1', 4, 8) === 'ftyp') return { format: 'M4A', offset, header } as const

  // Consecutive ID3v2 tags and padding outside their declared sizes are legal.
  // ID3 alone is insufficient because it can also precede raw AAC.
  let tags = 0
  let padding = 0
  while (header.length) {
    if (header.length >= 10 && header.toString('latin1', 0, 3) === 'ID3') {
      if (++tags > 32) break
      let size = 0
      for (const byte of header.subarray(6, 10)) size = size * 128 + (byte & 127)
      const footer = header[3] === 4 && (header[5] & 0x10) !== 0
      offset += 10 + size + (footer ? 10 : 0)
    } else if (tags && header[0] === 0) {
      const next = header.findIndex(byte => byte !== 0)
      const length = next < 0 ? header.length : next
      padding += length
      if (padding > 64 * 1024) break
      offset += length
    } else {
      const flags = header[1]
      if (header[0] === 0xff && (flags & 0xe6) === 0xe2 && (flags & 0x18) !== 8) {
        return { format: 'MP3', offset, header } as const
      }
      break
    }
    header = await read(offset)
  }
  throw new Error('Unsupported audio format')
}
