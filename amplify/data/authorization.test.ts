import type { defineData } from '@aws-amplify/backend'
import { describe, expect, it, vi } from 'vitest'
import { ingestFeedFunction } from '../functions/ingest-feed/resource'
import { keepEpisodeFunction } from '../functions/keep-episode/resource'
import { organizeLibraryFunction } from '../functions/organize-library/resource'
import { publishedChaptersFunction } from '../functions/published-chapters/resource'
import { refreshFeedsFunction } from '../functions/refresh-feeds/resource'
import { saveBookStateFunction } from '../functions/save-book-state/resource'
import { saveEpisodeStateFunction } from '../functions/save-episode-state/resource'
import { searchEpisodesFunction } from '../functions/search-episodes/resource'
import { searchPodcastsFunction } from '../functions/search-podcasts/resource'
import { subscribeFunction } from '../functions/subscribe/resource'
import { topPodcastsFunction } from '../functions/top-podcasts/resource'
import { transcriptFunction } from '../functions/transcript/resource'
import { unsubscribeFunction } from '../functions/unsubscribe/resource'
import './resource'

// Who may do what, read from the GraphQL that Amplify makes of the schema and
// deploys. This is what the rules say, not proof that AppSync applies them:
// only a call to a deployed backend shows that.

type DataProps = Parameters<typeof defineData>[0]

/** What `resource.ts` gives `defineData`: the schema, and how callers are told apart. */
const given = vi.hoisted(() => ({ data: undefined as DataProps | undefined }))
vi.mock('@aws-amplify/backend', async (original) => ({
  ...(await original<typeof import('@aws-amplify/backend')>()),
  defineData: (props: DataProps) => {
    given.data = props
    return {}
  },
}))

const OWNER_READS = '@model @auth(rules: [{allow: owner, operations: [read], ownerField: "listenerId", identityClaim: "sub"}])'
const SIGNED_IN = '@auth(rules: [{allow: private}])'
const OPERATIONS = ['Query', 'Mutation', 'Subscription']

function compiled() {
  const schema = given.data?.schema
  if (!schema || typeof schema === 'string' || !('transform' in schema)) throw new Error('resource.ts gave defineData no schema to compile')
  return schema.transform()
}

/** Each `type` in the compiled GraphQL: its name, its directives and one line for each field. */
function types() {
  return [...compiled().schema.matchAll(/^type (\w+)(.*?)\s*\{\n([\s\S]*?)\n\}$/gm)].map(([, name, directives, body]) => ({
    name,
    directives: directives.trim(),
    fields: body.split('\n').map((line) => line.trim()),
  }))
}

const models = () => types().filter((type) => type.directives.startsWith('@model'))
const operations = () => types().filter((type) => OPERATIONS.includes(type.name)).flatMap((type) => type.fields)

describe('the data API', () => {
  it('tells its callers apart by their sign-in, and in no other way', () => {
    expect(given.data?.authorizationModes).toEqual({ defaultAuthorizationMode: 'userPool' })
  })

  it('lets a listener read their own records, and change none of them directly', () => {
    const rules = Object.fromEntries(models().map((model) => [model.name, model.directives]))

    expect(Object.keys(rules)).toEqual(expect.arrayContaining(['Podcast', 'Episode', 'EpisodeState', 'BookState', 'SubscribeRequest']))
    // A model with no rule of its own takes the schema's, which lets every signed-in listener read and write it.
    expect(rules).toEqual(Object.fromEntries(Object.keys(rules).map((name) => [name, OWNER_READS])))
  })

  it('gives no field of a record a rule of its own', () => {
    expect(models().flatMap((model) => model.fields.filter((field) => field.includes('@auth')))).toEqual([])
  })

  it('answers every query and mutation from a function, and only for a signed-in listener', () => {
    const guarded = /^\w+(\(.*\))?: \S+ @function\(name: "\w+"(, invocationType: Event)?\) @auth\(rules: \[\{allow: private\}\]\)$/

    expect(operations()).toEqual(expect.arrayContaining([expect.stringMatching(/^subscribe\(/), expect.stringMatching(/^saveEpisodeState\(/)]))
    expect(operations().filter((operation) => !guarded.test(operation))).toEqual([])
  })

  it('answers ad skipping eligibility without accepting a caller-supplied identity', () => {
    expect(operations()).toContainEqual(expect.stringMatching(/^adSkippingEligible: Boolean! @function/))
  })

  it('accepts only an episode and optional recording pin for prepared playback', () => {
    expect(operations()).toContainEqual(expect.stringMatching(
      /^preparedPlayback\(episodeId: String!, recordingId: String, digest: String, objectVersion: String\): String @function/,
    ))
  })

  it('accepts only a pagination cursor for prepared episode markers', () => {
    expect(operations()).toContainEqual(expect.stringMatching(/^preparedEpisodes\(after: String\): String @function/))
  })

  it('has no rule but those two', () => {
    const rules = compiled().schema.match(/@auth\(.*?\]\)/g) ?? []

    expect([...new Set(rules)].sort()).toEqual([OWNER_READS.replace('@model ', ''), SIGNED_IN].sort())
  })

  it('returns its other types to signed-in listeners only', () => {
    const others = types().filter((type) => !type.directives.startsWith('@model') && !OPERATIONS.includes(type.name))

    expect(others.length).toBeGreaterThan(0)
    expect(others.filter((type) => type.directives !== '@aws_cognito_user_pools').map((type) => type.name)).toEqual([])
  })

  it('opens every record to these functions, and to no other', () => {
    const trusted = {
      ingestFeedFunction,
      keepEpisodeFunction,
      organizeLibraryFunction,
      publishedChaptersFunction,
      refreshFeedsFunction,
      saveBookStateFunction,
      saveEpisodeStateFunction,
      searchEpisodesFunction,
      searchPodcastsFunction,
      subscribeFunction,
      topPodcastsFunction,
      transcriptFunction,
      unsubscribeFunction,
    }
    const nameOf = (provider: unknown) => Object.entries(trusted).find(([, fn]) => fn === provider)?.[0] ?? 'another function'

    expect(compiled().functionSchemaAccess.map((access) => nameOf(access.resourceProvider)).sort()).toEqual(Object.keys(trusted).sort())
  })
})
