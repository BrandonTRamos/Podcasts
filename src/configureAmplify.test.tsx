import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'
import { App } from './App'
import { configureAmplify } from './configureAmplify'
import { FakeCognito, fakeOutputs } from './test/fakeCognito'
import { fakeDataApi, fakeIphoneServices } from './test/fakes'
import { pull } from './test/ui'

// Amplify's own sign-in and requests, configured as the app configures it with
// what a deploy writes, which names an identity pool. The network is a fake.

const DATA_API = 'https://data.example.com/graphql'
/** How many GetId calls a second AWS allows. */
const GET_ID_LIMIT = 25
/** More than that, as each request made at once would make a call of its own. */
const PODCASTS = 30

const deployedOutputs = {
  ...fakeOutputs,
  auth: {
    ...fakeOutputs.auth,
    identity_pool_id: 'us-east-1:00000000-0000-0000-0000-000000000000',
    unauthenticated_identities_enabled: false,
  },
  data: {
    url: DATA_API,
    aws_region: 'us-east-1',
    default_authorization_type: 'AMAZON_COGNITO_USER_POOLS',
    authorization_types: [],
    model_introspection: {
      version: 1,
      models: {},
      enums: {},
      nonModels: {
        EventInvocationResponse: {
          name: 'EventInvocationResponse',
          fields: { success: { name: 'success', isArray: false, type: 'Boolean', isRequired: true, attributes: [] } },
        },
      },
      queries: {
        adSkippingEligible: {
          name: 'adSkippingEligible', isArray: false, type: 'Boolean', isRequired: true, arguments: {},
        },
      },
      mutations: {
        refreshPodcast: {
          name: 'refreshPodcast',
          isArray: false,
          type: { nonModel: 'EventInvocationResponse' },
          isRequired: false,
          arguments: { podcastId: { name: 'podcastId', isArray: false, type: 'ID', isRequired: true } },
        },
      },
    },
  },
}

/** The podcasts that the data API was asked to refresh, by requests with a token. */
let refreshed: string[]
/** The calls made to the identity pool. */
let identityCalls: string[]
let cognito: FakeCognito
let eligibility: () => Promise<boolean | null>

const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  eligibility = async () => false
  refreshed = []
  identityCalls = []
  cognito = new FakeCognito()
  const userPool = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    if (String(url) === DATA_API) {
      if (!headers.get('authorization')?.startsWith('fake-access.')) return json({ errors: [{ message: 'Unauthorized' }] }, 401)
      if (String(init?.body).includes('adSkippingEligible')) return json({ data: { adSkippingEligible: await eligibility() } })
      const { variables } = JSON.parse(String(init!.body)) as { variables: { podcastId: string } }
      refreshed.push(variables.podcastId)
      return json({ data: { refreshPodcast: { success: true } } })
    }
    const target = headers.get('x-amz-target') ?? ''
    if (!target.startsWith('AWSCognitoIdentityService.')) return userPool(url, init)
    // Every call here is within a second, retries included, so none is allowed again.
    identityCalls.push(target)
    if (target.endsWith('.GetId')) {
      if (identityCalls.filter((call) => call === target).length > GET_ID_LIMIT) {
        return json({ __type: 'TooManyRequestsException', message: 'Rate exceeded' }, 400)
      }
      return json({ IdentityId: 'us-east-1:example' })
    }
    const Credentials = { AccessKeyId: 'fake', SecretKey: 'fake', SessionToken: 'fake', Expiration: Date.now() / 1000 + 3600 }
    return json({ IdentityId: 'us-east-1:example', Credentials })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('refreshes every podcast of a large library at once, with no call to the identity pool to be refused', async () => {
  configureAmplify(deployedOutputs)
  const amplify = amplifyServices()
  expect(await amplify.auth.signIn('owner@example.com', 'correct horse battery')).toMatchObject({ ok: true })
  const data = fakeDataApi()
  const ids = Array.from({ length: PODCASTS }, (_, i) =>
    data.seedPodcast(`https://feeds.example.com/${i}.xml`, { title: `Show ${i}` }),
  )
  const refreshPodcast = amplify.data.refreshPodcast
  render(<App services={fakeIphoneServices({ auth: amplify.auth, data: { ...data, refreshPodcast } })} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  await act(() => Promise.resolve())

  await pull(300)
  await vi.waitFor(() => expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument(), { timeout: 4000 })

  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect([...refreshed].sort()).toEqual([...ids].sort())
  expect(identityCalls).toEqual([])
})

it('shares a current pilot credential only after server approval and revokes it despite a late grant', async () => {
  configureAmplify(deployedOutputs)
  const configure = vi.fn(async () => {})
  const { auth } = amplifyServices(undefined, configure)
  expect(await auth.signIn('owner@example.com', 'correct horse battery')).toMatchObject({ ok: true })
  const read = () => auth.refreshPreparedAccess!(subject => subject === 'example-user')
  eligibility = async () => true
  expect(await read()).toBe(true)
  expect(configure).toHaveBeenCalledWith({
    owner: 'example-user', endpoint: DATA_API, token: expect.stringMatching(/^fake-access\./),
  })

  eligibility = async () => null
  await expect(read()).rejects.toThrow()
  expect(configure).toHaveBeenCalledTimes(1)

  let release!: (allowed: boolean) => void
  let began!: () => void
  const started = new Promise<void>(resolve => { began = resolve })
  eligibility = () => new Promise(resolve => { release = resolve; began() })
  const old = read()
  await started
  eligibility = async () => false
  expect(await read()).toBe(false)
  release(true)
  await old
  expect(configure).toHaveBeenCalledTimes(2)
  expect(configure).toHaveBeenLastCalledWith({ owner: 'example-user' })
  await auth.signOut()
})

it('clears an already authenticated Amplify session before retrying the requested sign-in', async () => {
  configureAmplify(deployedOutputs)
  const { auth } = amplifyServices()
  expect(await auth.signIn('first@example.com', 'first password')).toMatchObject({ ok: true })
  // Amplify still holds valid credentials while a replacement login is submitted.
  cognito.subject = 'next-listener'
  const result = await auth.signIn('next@example.com', 'second password')
  expect(result).toMatchObject({ ok: true, user: { id: 'next-listener' } })
  expect(cognito.ended).toHaveLength(1)
  expect(await auth.storedSession()).toMatchObject({ status: 'signedIn', user: { id: 'next-listener' } })
})
