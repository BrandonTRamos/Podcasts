// Optional fixture authoring only. Never regenerate expectations during tests.
// From the repo root: node --import tsx scripts/adSkipping/test/pilot/render.ts
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { renderEpisode } from '../../render.ts'

const original = JSON.parse(await readFile(new URL('spots.json', import.meta.url), 'utf8'))
const { body, recording, format, timeline } = await renderEpisode(fileURLToPath(new URL('spots.mp3', import.meta.url)), {
  format: original.format, sha256: original.digest, duration: original.durationSeconds, intervals: original.intervals,
}, tmpdir())
const manifest = {
  version: 2, analysisVersion: original.analysisVersion, ...recording, format, size: body.length,
  objectVersion: 'spots-edited', intervals: [], timeline,
}
await writeFile(new URL('spots-edited.mp3', import.meta.url), body)
await writeFile(new URL('spots-edited.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n')
