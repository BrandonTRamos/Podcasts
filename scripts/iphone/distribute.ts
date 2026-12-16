// Separate Linux job. No installed dependencies or signing files.
import { sign } from 'node:crypto'

const { API_KEY, API_KEY_ID, API_ISSUER_ID, LISTENER_GROUP_ID } = process.env
const [bundleId, version, number] = process.argv.slice(2)

function bearer() {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const header = encode({ alg: 'ES256', kid: API_KEY_ID, typ: 'JWT' })
  const claims = encode({ iss: API_ISSUER_ID, iat: now, exp: now + 120, aud: 'appstoreconnect-v1' })
  const message = header + '.' + claims
  const signature = sign('sha256', Buffer.from(message), { key: API_KEY!, dsaEncoding: 'ieee-p1363' })
  return 'Bearer ' + message + '.' + signature.toString('base64url')
}

// Only our own messages may reach the public log. Never print a URL, Apple
// response, resource ID, network exception or signing error.
class Problem extends Error {}
class Waiting extends Error {
  delay = 30_000
}

async function poll<T>(minutes: number, check: () => Promise<T>): Promise<T> {
  const start = Date.now()
  const deadline = start + minutes * 60_000
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (!(error instanceof Waiting)) throw error
      const now = Date.now()
      const elapsed = Math.floor((now - start) / 1000)
      console.log(`${elapsed}s elapsed. ${error.message}`)
      if (now + error.delay >= deadline) {
        await new Promise(resolve => setTimeout(resolve, Math.max(0, deadline - now)))
        throw new Problem(`Timed out after ${minutes} minutes. ${error.message} Check App Store Connect and retry only the listener job.`)
      }
      await new Promise(resolve => setTimeout(resolve, error.delay))
    }
  }
}

async function request(path: string, body?: object) {
  const authorization = bearer()
  const response = await fetch('https://api.appstoreconnect.apple.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  }).catch(() => { throw new Waiting('Temporary Apple connection failure.') })
  const { status } = response
  if (status === 401 || status === 403) throw new Problem(`Apple denied access (HTTP ${status}). Check API credentials and permissions.`)
  if (status === 408 || status === 429 || status >= 500) {
    const wait = new Waiting(`Temporary Apple error (HTTP ${status}).`)
    const retry = response.headers.get('retry-after')
    if (retry) {
      const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
      if (delay > wait.delay) wait.delay = delay
    }
    throw wait
  }
  // A duplicate relationship still needs read-back.
  if (status !== (body ? 204 : 200) && !(body && status === 409)) {
    throw new Problem(`Apple rejected the request (HTTP ${status}). Check App Store Connect.`)
  }
  return response
}

interface Resource {
  id: string
  type: string
  attributes: Record<string, unknown>
  relationships?: Record<string, { data?: { id: string; type: string } }>
}

async function one(type: string, filters: Record<string, string>) {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(filters)) query.set(`filter[${name}]`, value)
  if (type === 'builds') query.set('include', 'app,preReleaseVersion')
  const response = await request(type + '?' + query)
  const { data, links, included } = await response.json().catch(() => {
    throw new Waiting('Incomplete Apple response.')
  }) as { data: Resource[]; links?: { next?: string }; included?: Resource[] }
  if (!links?.next && data.length === 0) return undefined
  if (links?.next || data.length !== 1 || data[0].type !== type || !data[0].id) {
    throw new Problem('Ambiguous Apple result. Check the exact release in App Store Connect.')
  }
  return { ...data[0], included }
}

async function processedBuild() {
  let id: string | undefined
  let app: string | undefined
  return poll(90, async () => {
    if (!app) {
      const match = await one('apps', { bundleId })
      if (match?.attributes.bundleId !== bundleId) throw new Problem('Check the TinCan bundle ID and API access.')
      app = match.id
    }
    const build = await one('builds', {
      app, version: number, 'preReleaseVersion.version': version, 'preReleaseVersion.platform': 'IOS',
    })
    if (!build) throw new Waiting('Upload not yet visible.')
    const { processingState, expired } = build.attributes
    if (build.attributes.version !== number || (id && id !== build.id)) throw new Problem('Unexpected build identity. Check the upload.')
    id = build.id
    if (processingState === 'FAILED' || processingState === 'INVALID') {
      throw new Problem(`Apple marked the build ${processingState}. Review processing errors in App Store Connect.`)
    }
    if (expired === true) throw new Problem('Build expired. A new release is required.')
    if (processingState === 'PROCESSING') throw new Waiting('Apple is processing the upload.')
    if (processingState !== 'VALID' || expired !== false) throw new Problem('Unknown build status. Check TestFlight.')

    const parent = build.relationships?.app?.data
    const release = build.relationships?.preReleaseVersion?.data
    const train = build.included?.find(item => item.type === 'preReleaseVersions' && item.id === release?.id)
    if (parent?.type !== 'apps' || parent.id !== app || release?.type !== 'preReleaseVersions' ||
        !release.id || train?.attributes.platform !== 'IOS' || train.attributes.version !== version) {
      throw new Problem('Unexpected app, platform or version. Check the upload.')
    }
    return { app, build: build.id }
  })
}

async function assigned(group: string, build: string) {
  // Apple rejects combining app and builds. Both IDs were checked against the app.
  const match = await one('betaGroups', { id: group, builds: build })
  if (!match) return false
  if (match.id !== group) throw new Problem('Unexpected assignment. Check the listener group.')
  return true
}

let problem = 'Could not verify the processed build'
async function distribute() {
  if (!bundleId || !version || !number || !LISTENER_GROUP_ID) throw new Problem('Missing release details.')
  console.log(`Verifying TinCan ${version} (${number}).`)
  const { app, build } = await processedBuild()
  problem = 'Could not verify the internal listener group'
  const group = await poll(5, () => one('betaGroups', { app, id: LISTENER_GROUP_ID }))
  if (!group) throw new Problem('Check the configured listener group ID.')
  const { name, isInternalGroup, hasAccessToAllBuilds } = group.attributes
  if (group.id !== LISTENER_GROUP_ID || name !== 'TinCan Listeners' || isInternalGroup !== true || hasAccessToAllBuilds !== false) {
    throw new Problem('Check the group name, internal status and automatic distribution setting.')
  }

  problem = 'Could not confirm listener assignment'
  let submitted = false
  await poll(5, async () => {
    if (await assigned(group.id, build)) return
    if (submitted) throw new Waiting('Listener access is not yet visible.')
    // Even a lost response may have committed. Only retry reads in this job.
    submitted = true
    try {
      await request(`betaGroups/${encodeURIComponent(group.id)}/relationships/builds`, {
        data: [{ type: 'builds', id: build }],
      })
    } catch (error) {
      if (!(error instanceof Waiting)) throw error
      console.log('Assignment response uncertain. Checking listener access.')
      throw error
    }
    if (!await assigned(group.id, build)) throw new Waiting('Listener access is not yet visible.')
  })
  console.log(`Confirmed listener access to TinCan ${version} (${number}).`)
}

try {
  await distribute()
} catch (error) {
  const detail = error instanceof Problem ? error.message : 'Check the API key and App Store Connect response.'
  console.error('::error::' + problem + '. ' + detail)
  process.exitCode = 1
}
