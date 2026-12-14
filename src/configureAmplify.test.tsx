import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'
import { App } from './App'
import { configureAmplify } from './configureAmplify'
import { iphoneServices } from './iphoneServices'
import { FakeNativeBridge } from './test/fakeNativeBridge'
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
      queries: { legacyOwner: { name: 'legacyOwner', isArray: false, type: 'Boolean', isRequired: true } },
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
let proofs: unknown[]
let cognito: FakeCognito
/** The calls made to the identity pool. */
let identityCalls: string[]

const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  refreshed = []
  identityCalls = []
  proofs = []
  cognito = new FakeCognito()
  const userPool = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    if (String(url) === DATA_API) {
      if (!headers.get('authorization')?.startsWith('fake-access.')) return json({ errors: [{ message: 'Unauthorized' }] }, 401)
      const { query, variables } = JSON.parse(String(init!.body)) as { query: string; variables: { podcastId: string } }
      if (query.includes('legacyOwner')) {
        proofs.push(variables)
        return json({ data: { legacyOwner: false } })
      }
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
  const amplify = amplifyServices(undefined, { owner: 'example-user', current: () => true })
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

// Private library upgrade: test the actual phone assembly and Amplify adapter together, not a data seam.
it('fences an abandoned owner check and binds an invited session only after password confirmation', async () => {
  configureAmplify(deployedOutputs)
  const phone = iphoneServices(new FakeNativeBridge().openPage())
  const email = 'listener@example.com'
  cognito.invitation = 'new'
  const challenge = await phone.auth.signIn(email, 'Temporary9!')
  expect(challenge).toMatchObject({ ok: false, newPassword: true })
  const signedIn = await phone.auth.confirmPassword!(email, 'Private9!Password')
  if (!signedIn.ok) throw new Error('Invitation failed')
  phone.device.storage.set('lastEpisode', 'original-only')
  const abandoned = phone.open(signedIn.user, true)
  phone.dispose()
  await expect(abandoned).rejects.toThrow()
  expect(proofs).toEqual([])
  const library = await phone.open(signedIn.user, true)
  expect(proofs).toEqual([{}])
  expect(library.original).toBe(false)
  expect(library.device.storage.get('lastEpisode')).toBeNull()
  expect(phone.device.storage.get('lastEpisode')).toBe('original-only')
  await library.data.refreshPodcast('my-show')
  phone.dispose()
  await expect(library.data.refreshPodcast('late-show')).rejects.toThrow()
  expect(refreshed).toEqual(['my-show'])
})
