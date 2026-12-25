import { sign } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const bundle = 'com.brandontramos.tincan'

export function token() {
  const { API_KEY, API_KEY_ID, API_ISSUER_ID } = process.env
  if (!API_KEY || !API_KEY_ID || !API_ISSUER_ID) throw new Error('Missing Apple credentials')
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const header = encode({ alg: 'ES256', kid: API_KEY_ID, typ: 'JWT' })
  const claims = encode({ iss: API_ISSUER_ID, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' })
  const message = header + '.' + claims
  const signature = sign('sha256', Buffer.from(message), { key: API_KEY, dsaEncoding: 'ieee-p1363' })
  return message + '.' + signature.toString('base64url')
}

interface Resource {
  id: string
  type: string
  attributes: Record<string, unknown>
  relationships?: { betaTesters?: { data?: { id: string }[] }; buildBetaDetail?: { data?: { id: string } }; preReleaseVersion?: { data?: { id: string } } }
}

type Query = (path: string, params: Record<string, string>) => Promise<{ data: Resource[]; included?: Resource[] }>

const query: Query = async (path, params) => {
  const response = await fetch('https://api.appstoreconnect.apple.com/v1/' + path + '?' + new URLSearchParams(params), {
    headers: { Authorization: 'Bearer ' + token() },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    console.error('App Store Connect returned HTTP', response.status, 'for', path)
    throw new Error('Apple request failed')
  }
  return (await response.json()) as Awaited<ReturnType<Query>>
}

/** Only the existing Owner group receives pilots. Listeners are gated independently. */
export async function available(version: string, get: Query = query, buildID?: string) {
  const { data: apps } = await get('apps', { 'filter[bundleId]': bundle })
  if (apps.length !== 1 || apps[0].attributes.bundleId !== bundle) return false
  const app = apps[0].id
  const { data: internal } = await get('betaGroups', {
    'filter[app]': app,
    'filter[isInternalGroup]': 'true',
    include: 'betaTesters',
    'limit[betaTesters]': '1',
  })
  const groups = internal.filter(group => group.attributes.name === 'Owner')
  if (
    groups.length !== 1 ||
    !groups[0].attributes.isInternalGroup ||
    !groups[0].relationships?.betaTesters?.data?.length
  )
    return false
  const { data, included } = await get('builds', {
    'filter[app]': app,
    'filter[version]': version,
    'filter[betaGroups]': groups[0].id,
    'filter[preReleaseVersion.platform]': 'IOS',
    include: 'buildBetaDetail,preReleaseVersion',
  })
  const build = data.find(
    ({ id, attributes, relationships }) =>
      (!buildID || id === buildID) &&
      attributes.version === version &&
      attributes.processingState === 'VALID' &&
      attributes.expired === false &&
      included?.some(
        (detail) =>
          detail.type === 'buildBetaDetails' &&
          detail.id === relationships?.buildBetaDetail?.data?.id &&
          detail.attributes.internalBuildState === 'IN_BETA_TESTING',
      ),
  )
  if (!build) return false
  const train = included?.find(item => item.type === 'preReleaseVersions' && item.id === build.relationships?.preReleaseVersion?.data?.id)
  const marketing = train?.attributes.version
  if (train?.attributes.platform !== 'IOS' || typeof marketing !== 'string' || !/^\d+(\.\d+){0,2}$/.test(marketing)) return false
  return marketing
}

export async function waitForAvailability(version = process.env.BUILD_NUMBER, buildID?: string) {
  if (!version) throw new Error('Missing build number')
  for (let i = 0; i < 40; i++) {
    if (i) await delay(30000)
    const marketing = await available(version, query, buildID).catch(() => false)
    if (marketing) {
      console.log('TestFlight confirmed internal distribution for', version)
      return marketing
    }
  }
  throw new Error('Availability unconfirmed')
}
