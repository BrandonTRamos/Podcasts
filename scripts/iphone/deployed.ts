import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { modelFields } from '../../src/modelFields.ts'

/**
 * What a deploy publishes once its backend is live (amplify.yml): its commit,
 * and the SHA-256 of the configuration published with it.
 */
const MARKER = 'deployed-commit.txt'
/** Production's configuration, as the backend deploy wrote it. Public: it names no secret. */
export const OUTPUTS = 'amplify_outputs.json'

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

/** Gets a path the live site serves. Throws if it serves nothing there. */
type Get = (path: string) => Promise<string>

/**
 * Production's configuration, as the deploy published it, whichever commit
 * that was. Throws if what is published there is not a configuration.
 */
export async function productionOutputs(get: Get): Promise<string> {
  const text = await get(`/${OUTPUTS}`)
  requireOutputs(text)
  return text
}

/**
 * Production's configuration, once it is shown that production is the commit
 * checked out in `repo`, or a commit that differs from it in nothing deployed.
 * Throws, saying why, when that can't be shown.
 *
 * - The marker gives the commit deployed, and the backend is the same there,
 *   here and at every commit between. It is not enough that the two have the
 *   same one: a deploy between them may have changed the backend and not yet
 *   published, or failed before it could.
 * - The configuration is the one published with the marker: its SHA-256 is
 *   the marker's. A cache serving files from different deploys can't pass.
 */
export async function outputsOfThisCommit({ repo, get }: { repo: string; get: Get }): Promise<string> {
  const marker = readMarker(await get(`/${MARKER}`))
  requireSameBackend(marker.commit, repo)
  const text = await get(`/${OUTPUTS}`)
  if (createHash('sha256').update(text).digest('hex') !== marker.outputsHash) {
    throw new Error(`The live ${OUTPUTS} is not the one deployed with ${marker.commit}`)
  }
  requireOutputs(text)
  return text
}

/** Throws unless this is a backend configuration: which user pool and which data API, with its models. */
function requireOutputs(text: string) {
  type Model = { fields?: Record<string, { name?: unknown }> }
  let outputs: {
    auth?: { user_pool_id?: unknown }
    data?: { url?: unknown; model_introspection?: { models?: Record<string, Model> } }
  }
  try {
    outputs = JSON.parse(text) ?? {}
  } catch {
    outputs = {}
  }
  if (!outputs.auth?.user_pool_id || !outputs.data?.url || !outputs.data.model_introspection) {
    throw new Error(`The live ${OUTPUTS} is not a backend configuration`)
  }
  // A ticket build can be ahead of the published model. Amplify constructs
  // subscriptions synchronously, so even one unknown field can blank the app.
  const { models } = outputs.data.model_introspection
  for (const [model, fields] of Object.entries(modelFields)) {
    for (const field of fields) {
      if (models?.[model]?.fields?.[field]?.name !== field) {
        throw new Error(`Production lacks ${model}.${field} required by this iPhone build`)
      }
    }
  }
}

/** Reads the marker strictly: where there is none, the retirement page may be served in its place. */
function readMarker(text: string) {
  const [, commit, outputsHash] = /^([0-9a-f]{40}) ([0-9a-f]{64})\n$/.exec(text) ?? []
  if (!commit) throw new Error(`The live site's ${MARKER} does not say which commit is deployed`)
  return { commit, outputsHash }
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
