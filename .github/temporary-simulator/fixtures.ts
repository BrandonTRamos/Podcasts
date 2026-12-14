import type { AuthService, DataApi } from '../../src/services'
import type { KeyValueStorageInterface } from 'aws-amplify/utils'
import { fakeDataApi } from '../../src/test/fakes'

export const origin = 'https://127.0.0.1:8123'
export const feed = origin + '/fixture.xml'
export const show = 'Handover FM'
export const episode = 'Shared tone'
export const next = 'Up next'

function library() {
  const api = fakeDataApi()
  api.publishFeed(feed, { title: show })
  function ingest() {
    api.finishSubscribing()
    const podcast = api.podcastIdFor(feed)
    if (!podcast) throw new Error('No subscription')
    return api.ingest(podcast, [episode, next].map((title, i) => ({
      title, publishedAt: new Date(Date.now() - i * 86400000).toISOString(),
      durationSeconds: 120, enclosureUrl: origin + (i ? '/next.m4a' : '/tone.m4a'),
    })))
  }
  return { api, ingest }
}

export function fixture() {
  const libraries = { A: library(), B: library() }
  type Account = keyof typeof libraries
  const user = (id: Account) => ({ id, email: id.toLowerCase() + '@example.invalid' })
  let late: (() => void) | undefined
  function connect(storage: Pick<KeyValueStorageInterface, 'getItem' | 'setItem'>) {
    const key = 'simulator.listener'
    let active: Account | undefined
    const auth: AuthService = {
      async originalListener() { return undefined },
      async storedSession() {
        const id = await storage.getItem(key)
        if (id !== 'A' && id !== 'B') return { status: 'signedOut' }
        active = id
        return { status: 'signedIn', user: user(id) }
      },
      async signIn(email, password) {
        for (const id of ['A', 'B'] as const) {
          if (user(id).email === email && password === 'synthetic-' + id.toLowerCase()) {
            await storage.setItem(key, id)
            active = id
            return { ok: true, user: user(id) }
          }
        }
        return { ok: false, message: 'Unknown fixture login' }
      },
      async signOut() {
        active = undefined
        return { ok: true }
      },
    }
    // Resolve each request against the current session. An existing observer
    // keeps its original library, even if it finishes after another login.
    const data: DataApi = new Proxy<DataApi>(libraries.A.api, {
      get(_, key: keyof DataApi) {
        return (...args: unknown[]) => {
          if (!active) throw new Error('No fixture session')
          const api = libraries[active].api
          if (active === 'A' && key === 'observePodcasts') {
            const [observer] = args as Parameters<DataApi['observePodcasts']>
            return api.observePodcasts({
              ...observer,
              next(rows) {
                if (rows.length) late = () => observer.next(rows)
                observer.next(rows)
              },
            })
          }
          return Reflect.apply(api[key], api, args)
        }
      },
    })
    return { data, auth }
  }
  return {
    libraries, connect,
    deliverLate() {
      if (!late) throw new Error('No delayed snapshot')
      late()
    },
  }
}
