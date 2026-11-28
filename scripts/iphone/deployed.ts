import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { type Outputs, outputsIn } from './productionOutputs.ts'

/**
 * What a deploy writes once its backend is live (amplify.yml), and publishes
 * beside its page: its commit, and the SHA-256 of that page.
 */
const MARKER = 'deployed-commit.txt'

/**
 * Everything in this repo that a deploy makes the backend from: its own code,
 * what is installed to build and bundle it, and how it is deployed. Files that
 * are not there yet are listed too, as adding one counts.
 */
export const BACKEND_INPUTS = [
  'amplify',
  'amplify.yml',
  'package.json',
  'package-lock.json',
  '.npmrc',
  '.nvmrc',
  'tsconfig.json',
  // Runs on every install.
  'scripts/repair-lockfile.cjs',
]

export interface LivePage {
  page: string
  outputs: Outputs
}

/** Gets a path the live web app serves. Throws if it serves nothing there. */
type Get = (path: string) => Promise<string>

/** The live page, and the backend's configuration as its script holds it. */
export async function livePage(get: Get): Promise<LivePage> {
  const page = await get('/')
  const script = /<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"/.exec(page)?.[1]
  if (!script) throw new Error('The live page loads no script')
  return { page, outputs: outputsIn(await get(script)) }
}

/**
 * The configuration of production's backend, once it is shown that production
 * is the commit checked out in `repo`, or a commit that differs from it in
 * nothing deployed. Throws, saying why, when that can't be shown.
 *
 * - The marker gives the commit deployed, and the backend is the same there,
 *   here and at every commit between. It is not enough that the two have the
 *   same one: a deploy between them may have changed the backend and not yet
 *   published its page, or failed before it could.
 * - The page is the one that went out with the marker. Its script is named by
 *   its contents, so the configuration in it is that deploy's too. A cache
 *   serving files from different deploys can't pass.
 * - Building the web app from this commit, with that configuration, gives
 *   exactly that page. So the configuration was read back whole, and the
 *   client is this commit's.
 */
export async function outputsOfThisCommit({
  repo,
  get,
  pageBuiltWith,
}: {
  repo: string
  get: Get
  /** Builds the web app from this commit with this configuration, and gives its page. */
  pageBuiltWith: (outputs: Outputs) => Promise<string>
}): Promise<Outputs> {
  const marker = readMarker(await get(`/${MARKER}`))
  requireSameBackend(marker.commit, repo)
  const { page, outputs } = await livePage(get)
  if (createHash('sha256').update(page).digest('hex') !== marker.pageHash) {
    throw new Error(`The live page is not the one deployed with ${marker.commit}`)
  }
  if (page !== (await pageBuiltWith(outputs))) {
    throw new Error(`The live page, deployed from ${marker.commit}, is not the one built from this commit`)
  }
  return outputs
}

/** Reads the marker strictly: where there is none, the web app's page may be served in its place. */
function readMarker(text: string) {
  const [, commit, pageHash] = /^([0-9a-f]{40}) ([0-9a-f]{64})\n$/.exec(text) ?? []
  if (!commit) throw new Error(`The live web app's ${MARKER} does not say which commit is deployed`)
  return { commit, pageHash }
}

/**
 * Throws unless the commit deployed, the one checked out and every commit
 * between them have the same backend. Those between are all that `main` can
 * have been at: each comes after the earlier of the two, and is in the later
 * one's history. A branch merged since but begun before isn't between them.
 */
function requireSameBackend(deployed: string, repo: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
  const succeeds = (...args: string[]) => {
    try {
      git(...args)
      return true
    } catch {
      return false
    }
  }
  if (!succeeds('cat-file', '-e', `${deployed}^{commit}`)) {
    throw new Error(`Production is ${deployed}, which is not in this checkout's history`)
  }
  let range: string
  if (succeeds('merge-base', '--is-ancestor', deployed, 'HEAD')) range = `${deployed}..HEAD`
  else if (succeeds('merge-base', '--is-ancestor', 'HEAD', deployed)) range = `HEAD..${deployed}`
  else throw new Error(`Production is ${deployed}, which is neither before nor after this commit`)
  const between = git('rev-list', '--ancestry-path', range).split('\n').filter(Boolean)
  const backendOf = (commit: string) => git('ls-tree', commit, '--', ...BACKEND_INPUTS)
  const backend = backendOf(deployed)
  if (['HEAD', ...between].some((commit) => backendOf(commit) !== backend)) {
    throw new Error(`Production is ${deployed}, and the backend has changed between it and this commit`)
  }
}

/** Throws in a checkout without its history, where no deployed commit could ever be compared with this one. */
export function requireHistory(repo: string) {
  const shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: repo, encoding: 'utf8' }).trim()
  if (shallow !== 'false') throw new Error('This checkout has no history to find the deployed commit in (fetch-depth: 0)')
}
