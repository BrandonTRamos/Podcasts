import assert from 'node:assert/strict'
import test from 'node:test'
import { watchKeychain } from './diagnostics'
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

test('preserve native log answers and retain only the Keychain status across startup cleanup', async () => {
  const lines = [
    { number: 1, at: 0, text: 'keychain not read status=-34018 unlocked=true' },
    { number: 2, at: 0, text: 'keychain not written status=-1 unlocked=false extra' },
  ]
  const pending = { log: 'local', lines }
  const log = {
    read: async () => pending,
    stored: async () => {},
    onLines: () => () => {},
  }
  const failure = watchKeychain(log)
  assert.equal(failure(), undefined)
  assert.equal(await log.read(), pending)
  lines.length = 0
  await log.read()
  assert.equal(failure(), 'keychain-read status=-34018 unlocked=true')
  lines.push({ number: 3, at: 1, text: 'keychain not written status=-25308 unlocked=false' })
  await log.read()
  assert.equal(failure(), 'keychain-written status=-25308 unlocked=false')
})
