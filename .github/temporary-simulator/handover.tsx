import { Capacitor } from '@capacitor/core'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../../src/App'
import { browserDevice, legacyPlayerSettings } from '../../src/device'
import { assembleIphoneServices } from '../../src/iphoneAssembly'
import { capacitorBridge } from '../../src/native/capacitorBridge'
import { localStorageText } from '../../src/playbackLog'
import '../../src/index.css'
import { watchKeychain } from './diagnostics'
import { episode, feed, fixture, next, origin, show } from './fixtures'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Assertion failed')
}
async function event(body: string) {
  const response = await fetch(origin + '/event', { method: 'POST', body })
  check(response.ok)
}

let stage = 'startup'
let diagnosis = () => 'startup'
async function handover() {
  const { phase } = await (await fetch(origin + '/phase')).json()
  check(phase === 'start' || phase === 'resume')
  check(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios')
  for (const plugin of ['Audio', 'Books', 'Changes', 'Downloads', 'PlaybackLog', 'Tokens']) {
    check(Capacitor.isPluginAvailable(plugin))
  }
  await event(phase === 'start' ? 'ios' : 'ios-again')
  const bridge = capacitorBridge()
  const keychainFailure = watchKeychain(bridge.log)
  const backend = fixture()
  const services = assembleIphoneServices({
    bridge, device: browserDevice(), legacySettings: legacyPlayerSettings(),
    logText: localStorageText('tincan.playbackLog'),
    backend: session => backend.connect(session.storage),
  })
  function reason() {
    const log = services.device.playbackLog.lines().join('\n')
    if (has('Couldn’t prepare this device')) return 'prepare-account'
    if (has('Unknown fixture login')) return 'fixture-rejected'
    if (log.includes('sign-in item not understood')) return 'keychain-format'
    if (log.includes('sign-in not removed')) return 'keychain-remove'
    if (log.includes('sign-in not saved to the keychain')) return 'keychain-save'
    if (log.includes('sign-in not read from the keychain') && !log.includes('sign-in read from the keychain after all')) {
      return 'session-unconfirmed'
    }
    if (has('unreachable')) return 'shelf-network'
    if (has('Couldn’t access')) return 'shelf-storage'
    if (has('couldn’t be downloaded') || has('Download interrupted')) return 'download'
    if (log.includes('player failed')) return 'player'
    if (document.querySelector('[role=alert]')) return 'alert'
    if (document.querySelector('input[type=email]')) return 'login'
    if (document.querySelector('dialog[open]')) return 'dialog'
    return 'assertion'
  }
  diagnosis = () => [reason(), keychainFailure()].filter(Boolean).join(' ')
  stage = 'initial-session'
  createRoot(document.getElementById('root')!).render(<StrictMode><App services={services} /></StrictMode>)
  await until(() => !document.getElementById('splash'))
  const { A, B } = backend.libraries

  async function login(id: 'A' | 'B') {
    const name = id.toLowerCase()
    stage = 'email'
    await type('email', name + '@example.invalid')
    stage = 'password'
    await type('password', 'synthetic-' + name)
    stage = 'submit'
    await click('Sign in')
    stage = 'latest'
    await until(() => document.querySelector('h1')?.textContent === 'Latest episodes')
    stage = 'identity'
    check(services.listenerId() === id && services.canSync())
    stage = 'handover'
  }

  async function emptyPlayer() {
    const state = await bridge.audio.getState()
    check(!state.loaded && state.queued === 0 && !document.querySelector('[aria-label="Mini player"]'))
  }

  async function signOut(id: 'A' | 'B') {
    await podcasts()
    await click('More actions', 'header')
    await click('Sign out')
    await until(() => document.querySelector('input[type=email]'))
    check(!services.listenerId() && !services.canSync())
    await emptyPlayer()
    check((await bridge.changes.read({ owner: id })).changes.length === 0)
    check(!document.querySelector('nav') && !has(show))
    await event(id + '-cleared')
  }

  async function subscribe(id: 'A' | 'B') {
    await podcasts()
    await click('Add podcast')
    await type('url', feed)
    await click('Subscribe')
    await until(() => has('Checking the feed'))
    const [played, queued] = backend.libraries[id].ingest()
    await until(() => document.querySelector('h1')?.textContent === show && row(episode) && row(next))
    check(!row(episode)?.querySelector('progress') && !has('Downloaded'))
    await event(id + '-subscribed')
    return { played, queued }
  }

  if (phase === 'start') {
    await login('A')
    await event('A-login')
    await click('Settings')
    await until(() => checked('system'))
    document.querySelector<HTMLInputElement>('input[value=dark]')!.click()
    await until(() => checked('dark') && document.documentElement.dataset.theme === 'dark')
    await event('A-dark')
    stage = 'shelf-connect'
    await click('Connect Audiobookshelf')
    await until(() => has('Fixture shelf') && button('Refresh books'))
    stage = 'shelf-cover'
    await click('Library', 'nav[aria-label=Sections]')
    await click('Audiobooks')
    await until(() => document.querySelector<HTMLImageElement>('img[alt="Fixture novel cover"]')?.naturalWidth)
    const shelf = await bridge.books.current()
    check(!shelf.problem && shelf.books.length === 1 && shelf.books[0].supported)
    await event('A-shelf-cover')
    await sleep(2000)
    await event('relaunch')
    return
  }

  // Fresh process. No credential input or fixture backend state survives.
  stage = 'restore-session'
  await until(() => button('Settings'))
  check(services.listenerId() === 'A' && services.canSync())
  await click('Settings')
  await until(() => checked('dark') && has('Fixture shelf'))
  const shelf = await bridge.books.current()
  const book = shelf.books[0]
  check(!shelf.problem && book?.title === 'Fixture novel' && (await bridge.books.cover({ id: book.id })).image)
  stage = 'shelf-refresh'
  await click('Refresh books')
  await until(() => button('Refresh books'))
  check(!(await bridge.books.current()).problem)
  await event('A-restored')
  stage = 'handover'

  const a = await subscribe('A')
  await action(episode, 'Download')
  await until(() => row(episode)?.textContent?.includes('Downloaded'), 90000)
  await event('A-downloaded')
  await action(episode, 'Add to queue')
  await until(() => A.api.savedState(a.played)?.queueOrder != null)
  // Playing the first episode consumes its queue entry. Keep another behind it.
  await action(next, 'Add to queue')
  await until(() => A.api.savedState(a.queued)?.queueOrder != null)
  await event('A-queued')

  async function playing(id: string, minimum: number) {
    return until(async () => {
      const { loaded } = await bridge.audio.getState()
      check(loaded?.status !== 'failed')
      return loaded?.episode?.id === id && loaded.status === 'playing' && loaded.position >= minimum && loaded
    }, 45000)
  }

  async function playAndSave(id: 'A' | 'B', played: string, target: number) {
    await click(episode, '[aria-label="Episodes"]')
    const start = await playing(played, 0)
    check(start.position < 3)
    await playing(played, target)
    await click('Pause ' + episode, '[aria-label="Episodes"]')
    const paused = await until(async () => {
      const { loaded } = await bridge.audio.getState()
      return loaded?.episode?.id === played && loaded.status === 'paused' && loaded
    })
    check(paused.position >= target && paused.position < target + 5)
    const api = backend.libraries[id].api
    await until(() => Math.abs((api.savedState(played)?.positionSeconds ?? -1) - paused.position) < 0.6, 70000)
    await event(id + '-saved ' + paused.position.toFixed(2))
    return paused.position
  }

  const position = await playAndSave('A', a.played, 7)
  await click(episode, '[aria-label="Episodes"]')
  await playing(a.played, position + 0.6)
  check((await bridge.audio.getState()).queued === 1)
  await event('A-playing')
  await signOut('A')
  const saved = A.api.savedState(a.played)!.positionSeconds
  const order = A.api.savedState(a.queued)!.queueOrder
  check(order != null && Math.abs(saved - position) < 3)

  let exposed = false
  const watch = new MutationObserver(() => {
    if (has(show) || has(episode) || has('Fixture novel') || has('Fixture shelf') ||
        document.querySelector('[aria-label="Mini player"]')) exposed = true
  })
  watch.observe(document.body, { subtree: true, childList: true, characterData: true })
  await login('B')
  await until(() => has('No episodes yet.'))
  await emptyPlayer()
  await event('B-login')
  await podcasts()
  await until(() => has('No podcasts yet.'))
  backend.deliverLate()
  await sleep(1000)
  check(has('No podcasts yet.') && !has(show) && !has(episode))
  await click('Queue', 'nav[aria-label=Sections]')
  await until(() => has('Nothing queued.'))
  await noDownloads()
  await emptyPlayer()
  check(B.api.stateWrites().length === 0)
  await event('B-empty-late')
  await click('Settings')
  await until(() => checked('system') && button('Connect Audiobookshelf'))
  check(!document.documentElement.dataset.theme)
  await event('B-default')
  await click('Library', 'nav[aria-label=Sections]')
  await click('Audiobooks')
  await until(() => button('Connect Audiobookshelf') && document.querySelector('ul[aria-label="Audiobooks"]'))
  const empty = await bridge.books.current()
  check(!empty.library && !empty.problem && !empty.books.length && !has('Fixture novel') && !has('Fixture shelf'))
  check(!(await bridge.books.cover({ id: book.id })).image)
  // An A command already dispatched must not load its book into B's player.
  const stale = await bridge.audio.loadBook({ command: 'old-page-book', owner: 'A', book, speed: 1 })
  check(!stale.loaded)
  await emptyPlayer()
  watch.disconnect()
  check(!exposed)
  await event('B-no-shelf')
  const b = await subscribe('B')
  const other = await playAndSave('B', b.played, 21)
  check(other > saved + 5)
  await click('Show details')
  await click('Unsubscribe', 'dialog[open]')
  await click('Unsubscribe', 'dialog[open][role=alertdialog]')
  await until(() => has('No podcasts yet.'))
  check(!B.api.podcastIdFor(feed) && !B.api.savedState(b.played))
  check(A.api.podcastIdFor(feed) && A.api.savedState(a.queued)?.queueOrder === order)
  check(A.api.savedState(a.played)?.positionSeconds === saved)
  await event('B-unsubscribed')
  await signOut('B')

  await login('A')
  await event('A-login-again')
  await click('Queue', 'nav[aria-label=Sections]')
  await until(() => button(next, '[aria-label="Queued episodes"]'))
  check(document.querySelectorAll('[aria-label="Queued episodes"] li').length === 1)
  await event('A-queue')
  await noDownloads()
  await click('Settings')
  await until(() => checked('system') && button('Connect Audiobookshelf'))
  check(!(await bridge.books.cover({ id: book.id })).image)
  await event('A-no-download')
  await podcasts()
  const card = await until(() => Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="Podcasts"] button'))
    .find(item => item.textContent?.includes(show)))
  card.click()
  await until(() => row(next)?.textContent?.includes('Queued') && row(episode)?.querySelector('progress'))
  const value = row(episode)!.querySelector('progress')!.value
  check(Math.abs(value - saved) < 0.1 && !has('Downloaded'))
  await event('A-position ' + value.toFixed(2))
  await click(episode, '[aria-label="Episodes"]')
  const resumed = await playing(a.played, 0)
  check(Math.abs(resumed.position - saved) < 3 && resumed.position < other - 3)
  await playing(a.played, saved + 1)
  await click('Pause ' + episode, '[aria-label="Episodes"]')
  await event('A-resumed ' + resumed.position.toFixed(2))
  await event('done')
}

window.addEventListener('unhandledrejection', () => { void event('failure promise').catch(() => {}) })
window.addEventListener('error', () => { void event('failure script').catch(() => {}) })
void handover().catch(() => event('failure ' + stage + ' ' + diagnosis()).catch(() => {}))

async function until<T>(read: () => T | Promise<T>, timeout = 20000): Promise<NonNullable<Exclude<T, false>>> {
  const end = Date.now() + timeout
  do {
    const match = await read()
    if (match) return match as NonNullable<Exclude<T, false>>
    await sleep(120)
  } while (Date.now() < end)
  throw new Error('Timed out')
}

const has = (text: string) => document.body.innerText.includes(text)
const checked = (theme: string) => document.querySelector('input[name=theme][value=' + theme + ']:checked')
const row = (name: string) => button(name, '[aria-label="Episodes"]')?.closest('li')
function button(name: string, parent: string | Element = document.body) {
  const scope = typeof parent === 'string' ? document.querySelector(parent) : parent
  return Array.from(scope?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(item =>
    !item.disabled && item.getClientRects().length && !item.closest('[inert], [aria-hidden=true], dialog:not([open])') &&
    (item.getAttribute('aria-label') ?? item.textContent?.trim()) === name)
}

async function click(name: string, parent?: string | Element) {
  const found = await until(() => button(name, parent))
  found.click()
  await sleep(320)
}

async function type(kind: string, value: string) {
  const input = await until(() => document.querySelector<HTMLInputElement>('input[type=' + kind + ']'))
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(100)
}

async function podcasts() {
  await click('Library', 'nav[aria-label=Sections]')
  await click('Podcasts')
  await until(() => button('Add podcast'))
}

async function action(name: string, choice: string) {
  const item = await until(() => row(name))
  await click('More actions', item)
  await click(choice, item)
}

async function noDownloads() {
  await click('Downloads', 'nav[aria-label=Sections]')
  await until(() => has('Nothing is downloaded to this device.'))
  await sleep(600)
  check(has('Nothing is downloaded to this device.') && !has(episode))
}
