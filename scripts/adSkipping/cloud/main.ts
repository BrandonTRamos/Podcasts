import { readFileSync } from 'node:fs'
import { episode, type Work } from './episode.ts'
import { host } from './host.ts'

async function main() {
  if (process.argv[2] === '--episode') {
    const input: Work = JSON.parse(readFileSync(0, 'utf8'))
    console.log(JSON.stringify(await episode(input)))
    return
  }
  await host(JSON.parse(readFileSync('/run/tincan.json', 'utf8')))
}

void main().catch(() => { process.exitCode = 1 })
