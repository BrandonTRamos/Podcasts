// Called after altool succeeds. Only Node built-ins in the signing job.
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

async function request(path: string, body?: object) {
  const response = await fetch('https://api.appstoreconnect.apple.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: bearer(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  })
  if (response.status !== (body ? 204 : 200)) throw new Error('Apple request failed')
  return response
}

interface Resource {
  id: string
  type: string
  attributes: Record<string, unknown>
}

async function one(type: string, filters: Record<string, string>): Promise<Resource | undefined> {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(filters)) query.set(`filter[${name}]`, value)
  const { data, links } = await (await request(type + '?' + query)).json() as { data: Resource[]; links?: { next?: string } }
  if (!links?.next && data.length === 0) return undefined
  if (links?.next || data.length !== 1 || data[0].type !== type || !data[0].id) throw new Error('No unique match')
  return data[0]
}

async function processedBuild(app: string) {
  const filters = {
    app, version: number, 'preReleaseVersion.version': version, 'preReleaseVersion.platform': 'IOS',
  }
  let id: string | undefined
  for (let attempt = 0; attempt < 41; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 30_000))
    const build = await one('builds', filters)
    if (!build) continue
    const { version, processingState, expired } = build.attributes
    if (version !== number || (id && id !== build.id)) throw new Error('Wrong build')
    id = build.id
    if (processingState === 'PROCESSING') continue
    if (processingState !== 'VALID' || expired !== false) throw new Error('Build unavailable')
    return build
  }
  throw new Error('Processing timed out')
}

let problem = 'Could not verify the processed build'
async function distribute() {
  if (!bundleId || !version || !number) throw new Error('Missing release details')
  const app = await one('apps', { bundleId })
  if (app?.attributes.bundleId !== bundleId) throw new Error('Wrong app')
  const build = await processedBuild(app.id)
  problem = 'Could not verify the internal listener group'
  if (!LISTENER_GROUP_ID) throw new Error('Missing group ID')
  const group = await one('betaGroups', { app: app.id, id: LISTENER_GROUP_ID })
  if (!group) throw new Error('Missing group')
  const { name, isInternalGroup, hasAccessToAllBuilds } = group.attributes
  if (group.id !== LISTENER_GROUP_ID || name !== 'TinCan Listeners' || isInternalGroup !== true || hasAccessToAllBuilds !== false) {
    throw new Error('Wrong listener group')
  }
  problem = 'Could not confirm listener assignment'
  try {
    await request(`betaGroups/${encodeURIComponent(group.id)}/relationships/builds`, {
      data: [{ type: 'builds', id: build.id }],
    })
  } catch {
    // An interrupted POST or a duplicate relationship can still mean success.
    // Apple rejects app with builds. Both IDs were verified against this app above.
    const assigned = await one('betaGroups', { id: group.id, builds: build.id })
    if (assigned?.id !== group.id) throw new Error('Assignment unconfirmed')
  }
  console.log('Added the uploaded build to the internal listener group.')
}

try {
  await distribute()
} catch {
  // Apple responses, URLs and signing errors can identify the account.
  console.error('::error::' + problem + '. Check App Store Connect.')
  process.exitCode = 1
}
