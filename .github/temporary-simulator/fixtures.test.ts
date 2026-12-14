import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, feed } from './fixtures'

test('a second login sees a fresh subscription and cannot remove the first save', async () => {
  const { libraries } = fixture()
  const { A, B } = libraries
  assert.equal(A.api.podcastIdFor(feed), undefined)
  await A.api.subscribeToFeed(feed)
  const [one] = A.ingest()
  await A.api.saveEpisodeState(one, A.api.podcastIdFor(feed)!, { positionSeconds: 8 }, new Date().toISOString())
  assert.equal(B.api.podcastIdFor(feed), undefined)
  await B.api.subscribeToFeed(feed)
  const [two] = B.ingest()
  assert.equal(B.api.savedState(two), undefined)
  await B.api.unsubscribe(B.api.podcastIdFor(feed)!)
  assert.equal(B.api.podcastIdFor(feed), undefined)
  assert.equal(A.api.savedState(one)?.positionSeconds, 8)
})

test('the fixture delivers an outstanding A snapshot on demand after the session moves to B', async () => {
  const backend = fixture()
  const items = new Map<string, string>()
  const { data, auth } = backend.connect({
    async setItem(key, value) { items.set(key, value) },
    async getItem(key) { return items.get(key) ?? null },
  })
  assert.equal((await auth.storedSession()).status, 'signedOut')
  assert.ok((await auth.signIn('a@example.invalid', 'synthetic-a')).ok)
  const seen: string[][] = []
  const observe = () => data.observePodcasts({
    next(rows) { seen.push(rows.map(row => row.title)) },
    error() { assert.fail() },
  })
  const stop = observe()
  await data.subscribeToFeed(feed)
  backend.libraries.A.ingest()
  stop()
  await auth.signOut()
  assert.ok((await auth.signIn('b@example.invalid', 'synthetic-b')).ok)
  const stopB = observe()
  await Promise.resolve()
  assert.deepEqual(seen.at(-1), [])
  backend.deliverLate()
  assert.deepEqual(seen.at(-1), ['Handover FM'])
  stopB()
})
