import { createRoot } from 'react-dom/client'
import { App } from '../../src/App'
import { browserDevice } from '../../src/device'
import { assembleIphoneServices } from '../../src/iphoneAssembly'
import { capacitorBridge } from '../../src/native/capacitorBridge'
import { scopedPlugin } from '../../src/native/scopedPlugin'
import { libraryStorage } from '../../src/libraryStorage'
import { localStorageText } from '../../src/playbackLog'
import { fakeDataApi } from '../../src/test/fakes'

// The private-library upgrade must not assign an existing installation to the first login.
const bridge = capacitorBridge()
const device = browserDevice()
const root = document.getElementById('root')!
const owner = 'cedar'
const guest = 'birch'
const record = (item: string) => bridge.tokens.write({ item: 'fixture:' + item })
function check(value: unknown): asserts value {
  if (!value) throw new Error('Isolation failed')
}
async function denied(request: Promise<unknown>) {
  check(await request.then(() => false, () => true))
}
async function wait(ready: () => boolean) {
  const deadline = performance.now() + 15000
  while (!ready()) {
    check(performance.now() < deadline)
    await new Promise(requestAnimationFrame)
  }
}

function bearer(id: string, version: string) {
  return `fixture.${btoa(JSON.stringify({ sub: id, token_use: 'access' }))}.${version}`
}
function credentialItem(id: string, version = 'local', session = `refresh-${id}`) {
  const token = bearer(id, version)
  const tokens = { 'fixture.LastAuthUser': id, [`fixture.${id}.accessToken`]: token,
    [`fixture.${id}.idToken`]: token, [`fixture.${id}.refreshToken`]: session }
  return JSON.stringify({ version: 1, owner: id, email: `${id}@example.invalid`, tokens })
}
async function credentials(id: string, version?: string, session?: string) {
  await bridge.tokens.write({ item: credentialItem(id, version, session) })
}
async function authorized(id: string, generation: string) {
  await credentials(id)
  check(await bridge.verify!(id, generation) === (id === owner))
  return bridge.open(id, id === owner, generation, true)
}
async function tap(label: string) {
  const button = () => Array.from(root.querySelectorAll('button')).find(b => b.textContent === label)
  await wait(() => !!button())
  button()!.click()
}
let lateSearch: (() => Promise<void>) | undefined
async function screen(id: string, mode: 'online' | 'interrupt' | 'recover' | 'offline' | 'unwritable' = 'online') {
  const offline = mode === 'offline'
  if (!offline && mode !== 'recover') await credentials(id, id === owner ? 'expired' : 'local')
  let blocked = mode === 'interrupt' || mode === 'recover'
  const page = { ...bridge, tokens: { ...bridge.tokens, async write(options: { item: string }) {
    if (blocked || mode === 'unwritable') throw new Error('Storage unavailable')
    await bridge.tokens.write(options)
  } } }
  const original = id === owner
  const data = fakeDataApi()
  const title = original ? 'Cedar trail' : 'Birch wood'
  if (!offline) data.seedPodcast('https://fixtures.invalid/feed', { title })
  let leak = false
  const observer = new MutationObserver(() => {
    if (!original && /Cedar|Audiobooks/.test(root.textContent!)) leak = true
  })
  observer.observe(root, { subtree: true, childList: true, characterData: true })
  if (!original) {
    data.listBookStates = data.saveBookState = async () => { leak = true; throw new Error('Guest book call') }
  }
  const phone = assembleIphoneServices({ bridge: page, device: { ...device, isOnline: () => !offline }, logText: localStorageText('tincan.playbackLog'),
    legacyOwner: async sub => sub === owner,
    backend: session => ({ auth: {
      async storedSession() {
        if (offline) return { status: 'unconfirmed' }
        if (original) {
          for (const part of ['accessToken', 'idToken']) {
            await session.storage.setItem(`fixture.${id}.${part}`, bearer(id, 'local'))
          }
        }
        return { status: 'signedIn', user: { id, email: `${id}@example.invalid` } }
      },
      signIn: async () => ({ ok: false, message: 'Not invited' }), signOut: async () => ({ ok: true }),
    }, data: () => data }),
  })
  const open = phone.open
  let library: Awaited<ReturnType<typeof open>> | undefined
  phone.open = async (...args) => library = await open(...args)
  const view = createRoot(root)
  view.render(<App services={phone} />)
  const failure = () => root.textContent!.includes('Couldn’t sign out')
  if (mode === 'recover') {
    await wait(failure)
    check(!root.querySelector('input, nav') && await bridge.pending() === guest)
    blocked = false
    await tap('Retry')
    await wait(() => root.textContent!.includes('Sign in to TinCan'))
    const saved = await bridge.tokens.read()
    check(saved.found && !JSON.parse(saved.item).owner && !Object.keys(JSON.parse(saved.item).tokens).length)
    check(!await bridge.pending() && !libraryStorage(device.storage, guest).get('copy:podcasts'))
    view.unmount()
    observer.disconnect()
    check(!leak)
    return
  }
  const tab = () => Array.from(root.querySelectorAll('nav button')).find(button => button.textContent === 'Library')
  await wait(() => !!tab())
  ;(tab() as HTMLButtonElement).click()
  await wait(() => root.textContent!.includes(title))
  check(root.textContent!.includes('Audiobooks') === original && !leak)
  check(!phone.device.playbackLog.lines().join('').includes('Cedar private') || original)
  if (original && !offline && !lateSearch) {
    check(library?.verified)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const search = data.searchPodcasts
    let started = false
    data.searchPodcasts = async term => { started = true; await gate; return search(term) }
    const result = library.data.searchPodcasts('Cedar')
    check(started)
    lateSearch = async () => { release(); await denied(result) }
  }
  if (offline) check(library && !library.verified && library.user.id === owner)
  if (mode === 'interrupt') {
    await tap('Settings')
    await tap('Sign out')
    await wait(failure)
    const saved = await bridge.tokens.read()
    check(saved.found && JSON.parse(saved.item).owner === guest && await bridge.pending() === guest)
    check(!root.querySelector('input, nav'))
  }
  view.unmount()
  if (!blocked) await phone.lock()
  observer.disconnect()
  check(!leak)
}

async function run() {
  const pending = await bridge.pending()
  if (!pending && device.storage.get('originalCopied') === owner) {
    await screen(owner, 'offline')
    // The server now denies the formerly entitled listener. Even the same stored session must stay locked.
    await denied(bridge.verify!(owner, 'revoked'))
    await bridge.lock()
    await denied(bridge.open(owner, true, 'after-denial', false))
    await record('offline')
    return
  }
  if (!pending) {
    device.storage.set('copy:episodes:cedar', '["trail"]')
    localStorage.setItem('tincan.playbackLog', JSON.stringify({ lines: [{ at: Date.now(), text: 'Cedar private' }] }))
    const fresh = credentialItem(guest)
    check(!await bridge.verify!(guest, 'unsaved', fresh))
    await bridge.open(guest, false, 'unsaved', true, fresh)
    await bridge.lock()
    await denied(bridge.open(guest, false, 'no-persisted-login', false, fresh))
    await screen(guest)
    check(device.storage.get('originalCopied') === null)
    const stored = await bridge.tokens.read()
    check(stored.found)
    await bridge.tokens.write({ item: JSON.stringify({ ...JSON.parse(stored.item), owner }) })
    await denied(bridge.verify!(owner, 'spoof'))
    await denied(bridge.open(owner, true, 'spoof', true))
    await denied(bridge.open(owner, true, 'spoof', false))
    await credentials(guest)
    check(!await bridge.verify!(guest, 'forged'))
    await denied(bridge.open(guest, true, 'forged', true))
    const a = await authorized(owner, 'first')
    const journal = (await a.changes.read({})).changes
    check(journal.length === 1 && journal[0].id === 'pending' && Reflect.get(journal[0], 'future') === true)
    const download = (await a.downloads.read()).downloads[0]
    check(download.episode.id === 'trail' && download.status === 'downloaded' && download.url)
    await bridge.lock()
    await screen(guest, 'interrupt')
    await denied(bridge.open(owner, true, 'too-early', true))
    await record('upgrade-3')
    return
  }
  check(pending === guest)
  await screen(guest, 'recover')
  check(!await bridge.pending())
  await screen(owner, 'unwritable')
  const library = libraryStorage(device.storage, owner)
  check(library.get('copy:episodes:cedar') === '["trail"]' && library.get('log')?.includes('Cedar private'))
  const old = await bridge.open(owner, true, 'returning', false)
  const copy = (await old.downloads.read()).downloads[0]
  const episode = { ...copy.episode, enclosureUrl: 'fixture:local', podcastTitle: 'Cedar', artworkUrl: null }
  const item = { episode, localCopy: copy.url!, position: 0.25 }
  const loaded = await old.audio.load({ ...item, command: 'load', play: false })
  check(loaded.loaded?.episode?.id === 'trail')
  const queued = await old.audio.setQueue({ command: 'queue', queue: [{ ...item, episode: { ...episode, id: 'next' } }], known: [] })
  check(queued.queued === 1)
  await bridge.close()
  const b = await authorized(guest, 'other')
  check(lateSearch)
  await lateSearch()
  await denied(bridge.open(owner, true, 'second-spoof', false))
  await denied(bridge.open(owner, true, 'second-spoof', true))
  await denied(old.downloads.read())
  await denied(old.changes.remove({ ids: ['pending'] }))
  await denied(scopedPlugin<{ current(): Promise<unknown> }>('Books', 'other').current())
  await denied(b.changes.read({ owner }))
  const player = await b.audio.getState()
  check(!player.loaded && player.queued === 0 && !(await b.downloads.read()).downloads.length)
  check(!(await b.changes.read({})).changes.length)
  await bridge.close()
  await screen(guest)
  await screen(owner)
  const back = await bridge.open(owner, true, 'last', false)
  check((await back.downloads.read()).downloads[0].episode.id === 'trail')
  await denied(bridge.open(owner, true, 'unsaved-replacement', false, credentialItem(owner, 'rotated', 'replacement-session')))
  await credentials(owner, 'rotated', 'replacement-session')
  await denied(bridge.open(owner, true, 'replacement', false))
  await credentials(owner, 'rotated')
  await record('switch-4')
}
void run().catch(() => record('failure'))
