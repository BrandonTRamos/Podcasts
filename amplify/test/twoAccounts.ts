/** Destructive, disposable sandbox only. Never imported by the app or run by CI. */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { Amplify } from 'aws-amplify'
import { generateClient } from 'aws-amplify/data'
import { subject } from '../data/identity'
import type { Schema } from '../data/resource'

let stage = 'sandbox preflight'
let violation = false
const observers: { unsubscribe(): void }[] = []
function check(condition: unknown): asserts condition {
  if (!condition || violation) throw new Error('Isolation check failed')
}
function ok<T>(result: { data: T; errors?: readonly unknown[] }): NonNullable<T> {
  check(!result.errors?.length && result.data != null)
  return result.data
}
function denied(result: { data: unknown; errors?: readonly unknown[] }) {
  check(result.errors?.length && (result.data == null || (Array.isArray(result.data) && !result.data.length)))
}
async function until(ready: () => boolean | Promise<boolean>) {
  const end = Date.now() + 120_000
  while (!await ready()) {
    check(Date.now() < end)
    await pause(400)
  }
}
function listener(token: string, pool: string, region: string) {
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
  check(payload.iss === `https://cognito-idp.${region}.amazonaws.com/${pool}` && payload.exp > Date.now() / 1000 + 300)
  const owner = subject(payload.sub)
  const api = generateClient<Schema>({ authMode: 'none', headers: { Authorization: token } })
  const events = new Set<string>()
  const shows = new Set<string>()
  function watch() {
    const error = () => { violation = true }
    const event = (kind: string) => (item: { owner: string; id: string }) => {
      if (!item || item.owner !== owner) violation = true
      else events.add(`${kind}:${item.id}`)
    }
    const selectionSet: ['id', 'owner'] = ['id', 'owner']
    for (const method of ['onCreate', 'onUpdate', 'onDelete'] as const) {
      observers.push(api.models.Podcast[method]({ selectionSet }).subscribe({ next: event(method), error }))
      observers.push(api.models.EpisodeState[method]({ selectionSet }).subscribe({ next: event(`state-${method}`), error }))
    }
    observers.push(api.models.Podcast.observeQuery({ selectionSet }).subscribe({
      next: ({ items, isSynced }) => {
        if (items.some(item => item.owner !== owner)) violation = true
        if (!isSynced) return
        shows.clear()
        for (const item of items) shows.add(item.id)
      }, error,
    }))
  }
  return { api, owner, events, shows, watch }
}

type Listener = ReturnType<typeof listener>
async function subscribe({ api, owner, shows, events }: Listener, feedUrl: string) {
  const starts = await Promise.all([feedUrl, `${feedUrl}#duplicate`].map(url => api.mutations.subscribe({ feedUrl: url })))
  check(starts.every(start => ['alreadySubscribed', 'pending'].includes(ok(start).outcome)))
  await until(() => shows.size === 1)
  const [id] = shows
  await until(() => events.has(`onCreate:${id}`))
  const fields = ['id', 'podcastId', 'owner', 'listing', 'publishedAt'] as const
  await until(async () => {
    const dated = ok(await api.models.Episode.listEpisodesByDate({ listing: owner }, { limit: 51, selectionSet: [...fields] }))
    check(dated.every(row => row.owner === owner))
    return dated.length === 51 && dated.every(row => row.podcastId === id)
  })
  const latest = ok(await api.models.Episode.listEpisodesByDate({ listing: owner }, { limit: 50, sortDirection: 'DESC', selectionSet: [...fields] }))
  check(latest.length === 50 && latest.every((row, i) => row.owner === owner && row.podcastId === id && row.listing === owner
    && row.publishedAt && (!i || row.publishedAt <= latest[i - 1].publishedAt!)))
  const page = ok(await api.models.Podcast.get({ id }, { selectionSet: ['id', 'episodes.id', 'episodes.owner'] }))
  check(page.episodes.length && page.episodes.every(item => item.owner === owner))
  check(ok(await api.models.Podcast.list()).length === 1)
  const pending = starts.map(start => ok(start).requestId).filter(Boolean)
  check(pending.length && new Set(pending).size === 1)
  const [slot, attempt] = pending[0]!.split(':')
  const request = ok(await api.models.SubscribeRequest.get({ id: slot }))
  check(request.owner === owner && request.podcastId === id && request.attempt === attempt && request.status === 'subscribed')
  return { id, episodeId: latest[0].id, requestId: request.id }
}

async function probe(listener: Listener, other: Listener, victim: Awaited<ReturnType<typeof subscribe>>, categoryId: string) {
  const { api, owner } = listener
  const { id, episodeId, requestId } = victim
  check((await api.models.Podcast.get({ id }, { selectionSet: ['id', 'feedUrl', 'episodes.id'] })).data === null)
  check((await api.models.Episode.get({ id: episodeId })).data === null)
  check((await api.models.SubscribeRequest.get({ id: requestId })).data === null)
  check((await api.models.EpisodeState.get({ id: episodeId })).data === null)
  check((await api.models.Category.get({ id: categoryId })).data === null)
  denied(await api.models.Episode.listEpisodesByDate({ listing: other.owner }, { limit: 1 }))
  denied(await api.models.Podcast.update({ id, owner }))
  const own = [...listener.shows][0]
  denied(await api.models.Podcast.update({ id: own, owner: other.owner }))
  denied(await api.models.Podcast.update({ id: own, feedUrl: 'https://example.com/forbidden' }))
  denied(await api.models.Podcast.delete({ id }))
  denied(await api.models.SubscribeRequest.update({ id: requestId, status: 'failed' }))
  denied(await api.models.Category.create({ id: randomUUID(), owner: other.owner, name: 'spoof' }))
  denied(await api.mutations.saveEpisode({ id: episodeId, podcastId: id, changedAt: new Date().toISOString(), played: true }))
  denied(await api.mutations.arrangePodcast({ id: [...listener.shows][0], categoryId }))
  check(ok(await api.queries.searchEpisodes({ podcastId: id, term: 'episode' })).episodes.length === 0)
  check(ok(await api.mutations.keepEpisode({ podcastId: id, episodeId })).outcome === 'notFound')
  check(ok(await api.queries.transcript({ episodeId })).outcome === 'none')
  check(ok(await api.queries.publishedChapters({ episodeId })).outcome === 'none')
  ok(await api.mutations.refreshPodcast({ podcastId: id }))
  check(ok(await api.mutations.unsubscribe({ podcastId: id })))
  check(ok(await other.api.models.Podcast.get({ id })).owner === other.owner)
  let nextToken: string | null = null
  do {
    const page: { data: { owner: string }[]; nextToken?: string | null; errors?: readonly unknown[] } =
      await api.models.Episode.list({ limit: 7, nextToken })
    check(ok(page).every(item => item.owner === owner))
    nextToken = page.nextToken ?? null
  } while (nextToken)
}

// An expected Unauthorized closes Amplify’s shared connection. Keep deliberate denials off the listener event stream.
async function rejectBookSubscription(url: string, token: string, field: string) {
  const authorization = { host: new URL(url).host, Authorization: token }
  const endpoint = url.replace('https:', 'wss:').replace('.appsync-api.', '.appsync-realtime-api.')
  const header = Buffer.from(JSON.stringify(authorization)).toString('base64url')
  const socket = new WebSocket(endpoint, ['graphql-ws', `header-${header}`])
  const id = randomUUID()
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Subscription timeout')), 15000)
      const fail = () => { clearTimeout(timer); reject(new Error('Expected an explicit subscription denial')) }
      socket.onerror = socket.onclose = fail
      socket.onopen = () => socket.send(JSON.stringify({ type: 'connection_init' }))
      socket.onmessage = event => {
        const message = JSON.parse(String(event.data))
        if (message.type === 'ka') return
        if (message.type === 'connection_ack') {
          const data = JSON.stringify({ query: `subscription { ${field} { id owner } }`, variables: {} })
          socket.send(JSON.stringify({ id, type: 'start', payload: { data, extensions: { authorization } } }))
        } else if (message.id === id && message.type === 'error' && message.payload?.errors?.[0]?.errorType === 'Unauthorized') {
          clearTimeout(timer)
          resolve()
        } else fail()
      }
    })
  } finally { socket.close() }
}

async function run() {
  const env = process.env
  check(env.TINCAN_CHECK === 'disposable' && env.TINCAN_SANDBOX_OUTPUTS && env.TINCAN_SANDBOX_API_ID)
  const outputs = JSON.parse(readFileSync(env.TINCAN_SANDBOX_OUTPUTS, 'utf8'))
  const { url, aws_region: region } = outputs.data
  check(outputs.custom?.librarySandbox === true && /^[a-z0-9]+$/.test(env.TINCAN_SANDBOX_API_ID))
  check(url === `https://${env.TINCAN_SANDBOX_API_ID}.appsync-api.${region}.amazonaws.com/graphql` && /^[a-z0-9-]+$/.test(region))
  const feed = env.TINCAN_FIXTURE_FEED
  check(feed && new URL(feed).protocol === 'https:' && !new URL(feed).hash)
  Amplify.configure({ data: outputs.data, version: outputs.version })
  const a = listener(env.TINCAN_TOKEN_A!, outputs.auth.user_pool_id, region)
  const b = listener(env.TINCAN_TOKEN_B!, outputs.auth.user_pool_id, region)
  check(a.owner !== b.owner)
  check(ok(await a.api.queries.legacyOwner()) === true && ok(await b.api.queries.legacyOwner()) === false)
  const anonymous = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'query { listPodcasts { items { id } } }' }) })
  check(anonymous.status === 401 || anonymous.status === 403)
  for (const user of [a, b]) {
    check(!ok(await user.api.models.Podcast.list()).length && !ok(await user.api.models.Category.list()).length)
    user.watch()
  }
  stage = 'book entitlement and stream isolation'
  const bookId = createHash('sha256').update(randomUUID()).digest('hex')
  const book = { bookId, changedAt: new Date().toISOString(), position: 81, finished: false }
  let ownBook = false
  observers.push(a.api.models.BookState.onCreate().subscribe({ next: row => { ownBook = row?.owner === a.owner && row.id === bookId }, error: () => { violation = true } }))
  for (const field of ['onCreateBookState', 'onUpdateBookState', 'onDeleteBookState']) {
    await rejectBookSubscription(url, env.TINCAN_TOKEN_B!, field)
  }
  check(ok(await a.api.mutations.saveBook(book)).id === bookId)
  await until(() => ownBook)
  denied(await b.api.models.BookState.get({ id: bookId }))
  denied(await b.api.models.BookState.list())
  denied(await b.api.mutations.saveBook({ ...book, position: 400 }))
  denied(await b.api.models.BookState.create({ id: bookId, owner: b.owner, position: 1, finished: false }))
  denied(await b.api.models.BookState.update({ id: bookId, position: 20 }))
  denied(await b.api.models.BookState.delete({ id: bookId }))
  denied(await b.api.mutations.saveBook({ ...book, bookId: createHash('sha256').update(randomUUID()).digest('hex') }))
  check(ok(await a.api.models.BookState.get({ id: bookId })).position === 81)
  console.log('Verified original-only book access, event delivery and anonymous denial.')
  stage = 'shared feed, duplicate requests, nested pages and Latest'
  const first = await subscribe(a, feed)
  check(!b.shows.size && !ok(await b.api.models.Episode.list()).length)
  const page = await a.api.models.Episode.list({ limit: 1 })
  check(ok(page).length === 1 && page.nextToken)
  const replay = await b.api.models.Episode.list({ limit: 1, nextToken: page.nextToken })
  check(!replay.data?.length && !replay.nextToken)
  const second = await subscribe(b, feed)
  check(first.id !== second.id && first.episodeId !== second.episodeId)
  stage = 'state, categories, conflicts and guessed identifiers'
  const categories: string[] = []
  for (const [user, show, position] of [[a, first, 23], [b, second, 91]] as const) {
    const { api, events } = user
    const category = ok(await api.mutations.addCategory({ name: 'Fixture' }))
    categories.push(category.id)
    check(ok(await api.mutations.arrangePodcast({ id: show.id, categoryId: category.id })))
    const state = { id: show.episodeId, podcastId: show.id, positionSeconds: position, changedAt: new Date().toISOString() }
    check(ok(await api.mutations.saveEpisode(state)).positionSeconds === position)
    check(ok(await api.mutations.saveEpisode({ ...state, queueOrder: position })).queueOrder === position)
    const older = { ...state, positionSeconds: 1, changedAt: new Date(Date.parse(state.changedAt) - 5000).toISOString() }
    check(ok(await api.mutations.saveEpisode(older)).positionSeconds === position)
    await until(() => events.has(`onUpdate:${show.id}`) && events.has(`state-onCreate:${show.episodeId}`) && events.has(`state-onUpdate:${show.episodeId}`))
  }
  await probe(a, b, second, categories[1])
  await probe(b, a, first, categories[0])
  console.log('Verified separate subscriptions, Latest, categories, queue, conflicts and direct cross-account denials.')
  stage = 'refresh, deletion and resubscription'
  ok(await a.api.mutations.refreshPodcast({ podcastId: first.id }))
  check(ok(await a.api.mutations.unsubscribe({ podcastId: first.id })))
  await until(() => !a.shows.size && a.events.has(`onDelete:${first.id}`) && a.events.has(`state-onDelete:${first.episodeId}`))
  denied(await a.api.mutations.saveEpisode({ id: first.episodeId, podcastId: first.id, played: false, changedAt: new Date().toISOString() }))
  check(ok(await b.api.models.EpisodeState.get({ id: second.episodeId })).queueOrder === 91)
  check((await subscribe(a, feed)).id !== first.id)
  check(!violation)
  console.log('Verified scoped delete events, stale save denial and independent resubscription.')
}

try {
  await run()
} catch {
  console.error(`Library check failed at ${stage}. No data printed.`)
  process.exitCode = 1
} finally {
  for (const observer of observers) observer.unsubscribe()
}
