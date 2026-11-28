// Writes amplify_outputs.json for a signed iPhone build, from what the live site
// serves every visitor, so it needs no AWS credentials. Fails, writing nothing,
// when the site can't be read or holds no configuration, or the file is already
// here.
//
//   node scripts/iphone/fetchProductionOutputs.ts [--this-commit]
//
// --this-commit also waits until the live site is this checkout, deployed: until
// building the web app here, with the configuration found, gives exactly the
// page the site serves (scripts and styles are named by their contents). That
// shows the configuration was read back whole, and that Amplify Hosting has
// deployed this commit's backend.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { build } from 'vite'
import { outputsIn } from './productionOutputs.ts'

const SITE = 'https://main.d1s9jkcv1hp6j9.amplifyapp.com'
const OUTPUTS = 'amplify_outputs.json'
/** A deploy runs the checks, then the backend, then the frontend. */
const WAIT_MS = 40 * 60_000
const RETRY_MS = 30_000

async function get(path: string): Promise<string> {
  const response = await fetch(new URL(path, SITE), { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.text()
}

/** Writes the live site's configuration, and gives back its page. */
async function writeLiveOutputs(): Promise<string> {
  const page = await get('/')
  const script = /<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"/.exec(page)?.[1]
  if (!script) throw new Error('The live page loads no script')
  const outputs = outputsIn(await get(script))
  writeFileSync(OUTPUTS, JSON.stringify(outputs, null, 2))
  return page
}

async function webPageBuiltHere(): Promise<string> {
  const outDir = mkdtempSync(join(tmpdir(), 'tincan-web-'))
  try {
    await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
    return readFileSync(join(outDir, 'index.html'), 'utf8')
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

async function waitForThisCommit() {
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    let problem = 'The live site is not this commit'
    try {
      const livePage = await writeLiveOutputs()
      if (livePage === (await webPageBuiltHere())) return
    } catch (error) {
      problem = String(error)
    }
    // Never left behind for a later step to build with.
    rmSync(OUTPUTS, { force: true })
    if (Date.now() > deadline) throw new Error(`${problem}, and the wait is over. Has Amplify Hosting deployed it?`)
    console.log(`${problem}. Trying again in ${RETRY_MS / 1000} seconds.`)
    await sleep(RETRY_MS)
  }
}

// On a developer's machine that file is their sandbox's.
if (existsSync(OUTPUTS)) throw new Error(`${OUTPUTS} is already here, and would be overwritten`)

if (process.argv.includes('--this-commit')) {
  await waitForThisCommit()
  console.log(`The live site is this commit. Wrote ${OUTPUTS}.`)
} else {
  await writeLiveOutputs()
  console.log(`Wrote ${OUTPUTS} from the live site.`)
}
