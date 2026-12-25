import { appendFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { token, waitForAvailability } from './testFlight.ts'

interface Resource {
  id: string
  attributes: {
    ownerName?: string
    repositoryName?: string
    canonicalName?: string
    isDeleted?: boolean
    sourceCommit?: { commitSha?: string }
    number?: number
    executionProgress?: string
    completionStatus?: string
    version?: string
  }
}
type Request = (path: string, body?: object) => Promise<{ data: Resource | Resource[]; links?: { next?: string } }>
const base = 'https://api.appstoreconnect.apple.com/v1/'
const request: Request = async (path, body) => {
  const url = new URL(path, base)
  if (!url.href.startsWith(base)) throw new Error('Invalid Apple URL')
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    // Apple error details can contain account identifiers. Log only the operation and symbolic codes.
    const failure = (await response.json().catch(() => null)) as { errors?: unknown } | null
    const codes = Array.isArray(failure?.errors)
      ? failure.errors
          .map((e: { code?: string }) => e?.code)
          .filter((code: unknown) => typeof code === 'string' && /^[A-Z][A-Z_.]{1,80}$/.test(code))
      : []
    console.error(body ? 'Start archive' : 'Read Apple resources', 'HTTP', response.status, codes.join(', '))
    throw new Error('Apple request failed')
  }
  return response.json() as ReturnType<Request>
}

function id(value?: string) {
  if (!value || !/^[a-zA-Z0-9-]+$/.test(value)) throw new Error('Invalid resource ID')
  return value
}

// Resolve the SCM resource from this workflow. Both apps use the same team.
export async function repository(workflow: string, send = request) {
  const { data } = await send('ciWorkflows/' + id(workflow) + '/repository')
  if (Array.isArray(data) || data.attributes.ownerName !== 'BrandonTRamos' || data.attributes.repositoryName !== 'Podcasts')
    throw new Error('Unexpected workflow repository')
  return id(data.id)
}

/** Apple starts from a branch. The post-clone script requires a matching SHA and run authorization before signing. */
export async function start(workflow: string, repo: string, ref: string, send = request) {
  if (!/^refs\/heads\/(main|ticket\/.+)$/.test(ref)) throw new Error('Unexpected branch')
  let path: string | undefined = 'scmRepositories/' + id(repo) + '/gitReferences?limit=200'
  while (path) {
    const page = await send(path)
    if (!Array.isArray(page.data)) throw new Error('Expected references')
    const branch = page.data.find((r) => r.attributes.canonicalName === ref && !r.attributes.isDeleted)
    if (branch) {
      const { data } = await send('ciBuildRuns', {
        data: {
          type: 'ciBuildRuns',
          relationships: {
            workflow: { data: { type: 'ciWorkflows', id: id(workflow) } },
            sourceBranchOrTag: { data: { type: 'scmGitReferences', id: id(branch.id) } },
          },
        },
      })
      if (Array.isArray(data)) throw new Error('Expected one build')
      return id(data.id)
    }
    path = page.links?.next
  }
  throw new Error('Branch missing in Xcode Cloud')
}

/** Never substitute the latest TestFlight build for the upload associated with this exact Apple run. */
export async function result(run: string, sha: string, send = request) {
  const path = 'ciBuildRuns/' + id(run)
  const { data } = await send(path)
  if (Array.isArray(data) || data.id.toLowerCase() !== run.toLowerCase()) throw new Error('Unexpected Apple run')
  const { executionProgress, completionStatus, sourceCommit, number } = data.attributes
  if (executionProgress === 'PENDING' || executionProgress === 'RUNNING') return null
  if (
    executionProgress !== 'COMPLETE' ||
    completionStatus !== 'SUCCEEDED' ||
    !sha ||
    sourceCommit?.commitSha !== sha ||
    !Number.isSafeInteger(number) ||
    !number ||
    number < 1
  )
    throw new Error('Unconfirmed archive')
  const builds = (await send(path + '/builds')).data
  if (!Array.isArray(builds) || builds.length > 1) throw new Error('Ambiguous Apple build')
  if (!builds.length) return null
  if (builds[0].attributes.version !== String(number)) throw new Error('Unexpected uploaded version')
  return { version: String(number), buildID: id(builds[0].id) }
}

async function main() {
  const env = process.env
  if (process.argv[2] === 'start') {
    if (!/^\d+$/.test(env.WEB_ARTIFACT ?? '') || !/^(sha256:)?[a-f0-9]{64}$/.test(env.WEB_DIGEST ?? ''))
      throw new Error('Missing web bundle')
    const workflow = id(env.CLOUD_WORKFLOW)
    const run = await start(workflow, await repository(workflow), env.GITHUB_REF!)
    writeFileSync(
      'tincan-release.json',
      JSON.stringify({
        sha: env.GITHUB_SHA,
        release: env.GITHUB_RUN_NUMBER + '.' + env.GITHUB_RUN_ATTEMPT,
        artifact: env.WEB_ARTIFACT,
        digest: env.WEB_DIGEST,
      }),
    )
    appendFileSync(env.GITHUB_OUTPUT!, 'run=' + run.toLowerCase() + '\n')
    return
  }
  if (process.argv[2] !== 'wait') throw new Error('Expected start or wait')
  for (let i = 0; i < 120; i++) {
    const upload = await result(env.CLOUD_RUN!, env.GITHUB_SHA!)
    if (upload) {
      const version = await waitForAvailability(upload.version, upload.buildID)
      const source = env.GITHUB_RUN_NUMBER + '.' + env.GITHUB_RUN_ATTEMPT
      appendFileSync(env.GITHUB_OUTPUT!, 'number=' + upload.version + '\nversion=' + version + '\nsource=' + source + '\n')
      return
    }
    await delay(20000)
  }
  throw new Error('Timeout')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch(() => {
    console.error('Xcode Cloud release unconfirmed. Check Apple before retrying. No automatic second upload.')
    process.exitCode = 1
  })
}
