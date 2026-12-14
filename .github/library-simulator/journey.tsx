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

async function screen(id: string) {
  const original = id === owner
  const data = fakeDataApi()
  const title = original ? 'Cedar trail' : 'Birch wood'
  data.seedPodcast('https://fixtures.invalid/feed', { title })
  let leak = false
  const observer = new MutationObserver(() => {
    if (!original && /Cedar|Audiobooks/.test(root.textContent!)) leak = true
  })
  observer.observe(root, { subtree: true, childList: true, characterData: true })
  if (!original) {
    data.listBookStates = data.saveBookState = async () => { leak = true; throw new Error('Guest book call') }
  }
  const phone = assembleIphoneServices({ bridge, device, logText: localStorageText('tincan.playbackLog'),
    legacyOwner: async sub => sub === owner,
    backend: () => ({ auth: {
      storedSession: async () => ({ status: 'signedIn', user: { id, email: `${id}@example.invalid` } }),
      signIn: async () => ({ ok: false, message: 'Not invited' }), signOut: async () => ({ ok: true }),
    }, data: () => data }),
  })
  const view = createRoot(root)
  view.render(<App services={phone} />)
  const tab = () => [...root.querySelectorAll('nav button')].find(button => button.textContent === 'Library')
  await wait(() => !!tab())
  ;(tab() as HTMLButtonElement).click()
  await wait(() => root.textContent!.includes(title))
  check(root.textContent!.includes('Audiobooks') === original && !leak)
  check(!phone.device.playbackLog.lines().join('').includes('Cedar private') || original)
  view.unmount()
  await phone.close()
  observer.disconnect()
  check(!leak)
}

async function run() {
  const pending = await bridge.pending()
  if (!pending) {
    device.storage.set('copy:episodes:cedar', '["trail"]')
    localStorage.setItem('tincan.playbackLog', JSON.stringify({ lines: [{ at: Date.now(), text: 'Cedar private' }] }))
    await screen(guest)
    check(device.storage.get('originalCopied') === null)
    const a = await bridge.open(owner, true, 'first', true)
    const journal = (await a.changes.read({})).changes
    check(journal.length === 1 && journal[0].id === 'pending' && Reflect.get(journal[0], 'future') === true)
    const download = (await a.downloads.read()).downloads[0]
    check(download.episode.id === 'trail' && download.status === 'downloaded' && download.url)
    await bridge.lock()
    await bridge.open(guest, false, 'leaving', true)
    await bridge.prepare(guest)
    await denied(bridge.open(owner, true, 'too-early', true))
    await record('upgrade-3')
    return
  }
  check(pending === guest)
  await bridge.prepare(guest)
  await bridge.close(guest)
  check(!await bridge.pending())
  await screen(owner)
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
  const b = await bridge.open(guest, false, 'other', true)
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
  await record('switch-4')
}
void run().catch(() => record('failure'))
