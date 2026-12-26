// Writes amplify_outputs.json for a signed iPhone build, from the file the
// deploy publishes (amplify.yml), so it needs no AWS credentials. Fails,
// writing nothing, when the site can't be read or publishes no configuration,
// or the file is already here.
//
//   node scripts/iphone/fetchProductionOutputs.ts [--this-commit]
//
// --this-commit also waits until the deploy's marker shows that production,
// its backend included, is this commit, or differs from it in nothing deployed,
// and takes only the configuration published with that marker (see
// deployed.ts). It needs a checkout with its history.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { OUTPUTS, outputsOfThisCommit, productionOutputs, requireHistory } from './deployed.ts'
import { newerPushWaiting } from './releaseInputs.ts'

const SITE = 'https://main.d1s9jkcv1hp6j9.amplifyapp.com'
/** A deploy runs the checks, then the backend, then publishes. */
const WAIT_MS = 40 * 60_000
const RETRY_MS = 30_000

async function get(path: string): Promise<string> {
  const response = await fetch(new URL(path, SITE), { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.text()
}

async function waitForThisCommit(): Promise<string> {
  requireHistory('.')
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    let problem: string
    try {
      return await outputsOfThisCommit({ repo: '.', get })
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error)
    }
    // Only the disposable push comparison may yield the queue. A real release must get its configuration.
    if (process.argv.includes('--for-push')) {
      let newer = false
      try {
        newer = newerPushWaiting()
      } catch {
        console.warn('Could not check for a newer push. Continuing the production wait.')
      }
      if (newer) {
        appendFileSync(process.env.GITHUB_OUTPUT!, 'decision=defer\n')
        process.exit(0)
      }
    }
    if (Date.now() > deadline) throw new Error(`${problem}. The wait is over. Has Amplify Hosting deployed this commit?`)
    console.log(`${problem}. Trying again in ${RETRY_MS / 1000} seconds.`)
    await sleep(RETRY_MS)
  }
}

// On a developer's machine that file is their sandbox's.
if (existsSync(OUTPUTS)) throw new Error(`${OUTPUTS} is already here, and would be overwritten`)

if (process.argv.includes('--this-commit')) {
  writeFileSync(OUTPUTS, await waitForThisCommit())
  console.log(`Production is this commit, or differs from it in nothing deployed. Wrote ${OUTPUTS}.`)
} else {
  writeFileSync(OUTPUTS, await productionOutputs(get))
  console.log(`Wrote ${OUTPUTS} from the one production publishes.`)
}
