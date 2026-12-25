// Preloaded only by release.test.ts. No network or Apple account.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { verify } from 'node:crypto'

const event = (text: string) => appendFileSync(join(process.env.RUNNER_TEMP!, 'events'), text + '\n')

// Advance both the polling deadline and JWT clock without sleeping.
const states = (process.env.STATES ?? 'VALID').split(',')
let now = 1_800_000_000_000
Date.now = () => now
globalThis.setTimeout = ((callback: () => void, ms: number) => {
  if (process.env.TRACE_SLEEP) event(`wait ${ms}`)
  now += ms
  queueMicrotask(callback)
}) as typeof setTimeout
let assigned = process.env.ASSIGN === 'already'
let reads = 0
let posts = 0
let appLookups = 0
let groupLookups = 0

globalThis.fetch = async (input, options) => {
  const url = new URL(String(input))
  const filter = (key: string) => url.searchParams.get(`filter[${key}]`)
  assert.equal(url.origin, 'https://api.appstoreconnect.apple.com')
  const token = new Headers(options?.headers).get('authorization')!
  const [header, payload, signature] = token.slice(7).split('.')
  assert.ok(token.startsWith('Bearer '))
  assert.ok(verify('sha256', Buffer.from(header + '.' + payload), {
    key: process.env.API_KEY!, dsaEncoding: 'ieee-p1363',
  }, Buffer.from(signature, 'base64url')))
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
  assert.equal(claims.iss, 'fake-issuer')
  assert.equal(claims.aud, 'appstoreconnect-v1')
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp - claims.iat <= 1200)

  const list = (type: string, id: string, attributes: object) => Response.json({ data: [{ type, id, attributes }] })
  if (options?.method === 'POST') {
    const { data } = JSON.parse(String(options.body))
    // The group-side write returned NOT_FOUND for a valid, testable build.
    if (url.pathname === '/v1/betaGroups/listeners/relationships/builds') {
      return new Response('fake-issuer', { status: 404 })
    }
    assert.equal(url.pathname, '/v1/builds/build-52-2/relationships/betaGroups')
    assert.deepEqual(data, [{ type: 'betaGroups', id: 'listeners' }])
    posts++
    if (process.env.ASSIGN === 'throttled' && posts === 1) {
      event('throttled')
      return new Response('fake-issuer', { status: 429, headers: { 'Retry-After': '60' } })
    }
    if (process.env.ASSIGN === 'unavailable') {
      event('unavailable')
      return new Response('fake-issuer', { status: 503 })
    }
    if (process.env.ASSIGN === 'denied') return new Response('fake-issuer', { status: 403 })
    if (process.env.ASSIGN === 'not-found') return new Response('fake-issuer', { status: 404 })
    event(`add build-52-2 to ${data[0].id}`)
    assigned = true
    if (process.env.ASSIGN === 'committed') return new Response('fake-issuer', { status: 503 })
    if (process.env.ASSIGN === 'duplicate') return new Response(null, { status: 409 })
    if (process.env.ASSIGN === 'lost') throw new Error('fake-issuer')
    return new Response(null, { status: 204 })
  }
  assert.equal(options?.method ?? 'GET', 'GET')
  if (url.pathname === '/v1/apps') {
    if (process.env.LOOKUP_RETRY && !appLookups++) throw new TypeError('fake-issuer')
    assert.equal(filter('bundleId'), 'com.brandontramos.tincan')
    return list('apps', 'app', { bundleId: 'com.brandontramos.tincan' })
  }
  if (url.pathname === '/v1/betaGroups') {
    assert.equal(filter('id'), 'listeners')
    if (filter('builds') !== null) {
      if (filter('app') !== null) return new Response(null, { status: 400 })
      assert.equal(filter('builds'), 'build-52-2')
      if (process.env.ASSIGN === 'throttled' || process.env.TRACE_ACCESS) event(assigned ? 'confirmed' : 'absent')
      if (!assigned || process.env.MATCH === 'missing' || (process.env.MATCH === 'delayed' && !reads++)) return Response.json({ data: [] })
      if (process.env.MATCH === 'other') return list('betaGroups', 'other', {})
    } else {
      if (process.env.LOOKUP_RETRY && !groupLookups++) return new Response('fake-issuer', { status: 503 })
      assert.equal(filter('app'), 'app')
    }
    const { GROUP } = process.env
    if (GROUP === 'missing') return Response.json({ data: [] })
    if (GROUP === 'denied') return new Response('fake-issuer', { status: 403 })
    return list('betaGroups', GROUP === 'other' ? 'other' : 'listeners', {
      name: GROUP === 'renamed' ? 'Other' : 'TinCan Listeners',
      isInternalGroup: GROUP !== 'external',
      hasAccessToAllBuilds: GROUP === 'automatic',
    })
  }
  assert.equal(url.pathname, '/v1/builds')
  assert.equal(filter('app'), 'app')
  assert.equal(filter('preReleaseVersion.platform'), 'IOS')
  assert.equal(filter('preReleaseVersion.version'), '2.0')
  if (filter('version') === '52.1') return list('builds', 'previous', { version: '52.1', processingState: 'VALID', expired: false })
  const expected = process.env.EXPECTED_NUMBER ?? '52.2'
  assert.equal(filter('version'), expected)
  const state = states.length > 1 ? states.shift()! : states[0]
  assert.equal(url.searchParams.get('include'), 'app,preReleaseVersion')
  if (state === 'cancel') process.kill(process.pid, 'SIGTERM')
  if (state === 'network') throw new TypeError('fake-issuer')
  if (state === 'rate') {
    const retry = process.env.RETRY_AFTER === 'date' ? new Date(now + 90_000).toUTCString() : process.env.RETRY_AFTER ?? '120'
    return new Response('fake-issuer', { status: 429, headers: { 'Retry-After': retry } })
  }
  if (state === 'malformed') return new Response('{"data":')
  if (/^4[0-9]{2}$/.test(state)) return new Response('fake-issuer', { status: Number(state) })
  if (state === 'unavailable') return new Response('fake-issuer', { status: 503 })
  if (state === 'unauthorized') return new Response('fake-issuer', { status: 401 })
  if (state === 'missing') return Response.json({ data: [] })
  if (state === 'ambiguous') {
    const attributes = { version: expected, processingState: 'VALID', expired: false }
    return Response.json({ data: ['one', 'two'].map(id => ({ type: 'builds', id, attributes })) })
  }
  if (state === 'wrong') return list('builds', 'other', { version: '51.2', processingState: 'VALID', expired: false })
  if (state === 'expired') return list('builds', 'old', { version: expected, processingState: 'VALID', expired: true })
  if (state === 'replacement') return list('builds', 'replacement', { version: expected, processingState: 'VALID', expired: false })
  return Response.json({
    data: [{
      type: 'builds', id: 'build-52-2',
      attributes: { version: expected, processingState: state.startsWith('wrong-') ? 'VALID' : state, expired: false },
      relationships: {
        app: { data: { type: 'apps', id: state === 'wrong-app' ? 'other' : 'app' } },
        preReleaseVersion: { data: { type: 'preReleaseVersions', id: 'release' } },
      },
    }],
    included: [{
      type: 'preReleaseVersions', id: 'release',
      attributes: { platform: state === 'wrong-platform' ? 'TV_OS' : 'IOS', version: state === 'wrong-version' ? '1.0' : '2.0' },
    }],
  })
}
