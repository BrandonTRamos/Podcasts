import { execFileSync } from 'node:child_process'

// Render source-time seeks independently with FFmpeg. Compare actual samples,
// including the final and first samples either side of each cut.
export function render(source: string, duration: number, intervals: { start: number, end: number }[]) {
  const starts = [0, ...intervals.map(i => i.end)]
  const ends = [...intervals.map(i => i.start), duration]
  const ranges = starts.flatMap((start, i) => start < ends[i]
    ? [`[0:a]atrim=start=${start}:end=${ends[i]},asetpts=PTS-STARTPTS`] : [])
  const filters = ranges.map((range, i) => range + `[a${i}];`).join('')
    + ranges.map((_, i) => `[a${i}]`).join('') + `concat=n=${ranges.length}:v=0:a=1`
  return execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-filter_complex', filters, '-f', 's16le', '-ac', '1', '-'],
    { maxBuffer: 16_000_000 })
}
