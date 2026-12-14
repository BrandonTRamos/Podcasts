import { createBookSync } from './iphoneBookSync'
import { createIphoneDownloads } from './iphoneDownloads'
import { createIphoneLog } from './iphoneLog'
import { createIphonePlayer } from './iphonePlayer'
import { createIphoneSession } from './iphoneSession'
import { libraryStorage, prepareLibrary } from './libraryStorage'
import { forgetLibrary, withLocalCopy } from './localCopy'
import { capability, type NativeBridge } from './native/bridge'
import type { TextStore } from './playbackLog'
import { sessionData } from './sessionData'
import type { AuthService, DataApi, Device, PlaybackLog, Services, User } from './services'

export interface Library extends Services {
  user: User
  generation: string
  verified: boolean
  original: boolean
  expire(): Promise<void>
}

export interface Phone {
  auth: AuthService
  device: Device
  offlineUser(): User | undefined
  pending(): Promise<string | undefined>
  open(user: User, verified: boolean): Promise<Library>
  close(forget?: string): Promise<void>
  lock(): Promise<void>
  dispose(): void
}

type Binding = { owner: string; current: () => boolean }

/** The sign-in service is page-wide. Nothing that can read content exists until an owner is known. */
export function assembleIphoneServices({ bridge, device: raw, logText, backend, legacyOwner, offlineUser, restart }: {
  bridge: NativeBridge
  device: Omit<Device, 'playbackLog'>
  logText: TextStore
  backend: (session: ReturnType<typeof createIphoneSession>) => {
    auth: AuthService
    data(binding: Binding, log: PlaybackLog): DataApi
  }
  legacyOwner(owner: string, current: () => boolean): Promise<boolean>
  offlineUser?(): User | undefined
  restart?(): void | Promise<never>
}) {
  const records = raw.storage
  let active: Library | undefined
  let lifetime: AbortController | undefined
  // Keychain diagnostics can be produced before a library is safe to open. Never export another session's log.
  const diagnostics: string[] = []
  const playbackLog: PlaybackLog = {
    record(line) { if (active) active.device.playbackLog.record(line); else diagnostics.push(line) },
    loaded(id) { active?.device.playbackLog.loaded(id) },
    lines: () => [...diagnostics, ...active?.device.playbackLog.lines() ?? []],
  }
  const session = createIphoneSession(bridge.tokens, playbackLog)
  const server = backend(session)
  const auth = session.withTokens(server.auth)
  const device = session.withWaiting({ ...raw, playbackLog })
  function dispose() {
    lifetime?.abort()
    lifetime = undefined
    active = undefined
  }

  async function open(user: User, verified: boolean): Promise<Library> {
    dispose()
    const { id: owner } = user
    lifetime = new AbortController()
    const { signal } = lifetime
    const generation = capability()
    const unsaved = session.unsavedItem()
    const storage = libraryStorage(records, owner, () => !signal.aborted)
    const ready = storage.get('ready')
    let original = ready === 'original'
    let online = verified && device.isOnline()
    if (online) {
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        const answer = bridge.verify?.(owner, generation, unsaved) ?? legacyOwner(owner, () => !signal.aborted)
        original = await Promise.race([answer, new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new DOMException('Unreachable', 'TimeoutError')), 8000)
        })])
        if (typeof original !== 'boolean' || (ready && original !== (ready === 'original'))) throw new Error('Conflicting entitlement')
      } catch (error) {
        const transport = (error instanceof DOMException && error.name === 'TimeoutError') ||
          (error as { code?: string } | null)?.code === 'OFFLINE'
        if (!transport || !ready || (offlineUser ?? session.offlineUser)()?.id !== owner) throw error
        // A failed online check must not enable sync. A still-valid signed-in session
        // launched in airplane mode instead keeps its generation when connectivity returns.
        verified = false
        online = false
      } finally {
        clearTimeout(timeout)
      }
      signal.throwIfAborted()
    }
    if (!online && ((!original && ready !== 'private') || (offlineUser ?? session.offlineUser)()?.id !== owner)) throw new Error('Unknown library')
    const native = await bridge.open(owner, original, generation, online, unsaved)
    signal.throwIfAborted()
    if (online) prepareLibrary(records, owner, original, logText)
    const legacyLog = original && storage.get('log') === null && logText.read() !== null
    const log = createIphoneLog(native.log, legacyLog ? {
      read: logText.read,
      write: value => { if (!signal.aborted) logText.write(value) },
    } : {
      read: () => storage.get('log'),
      write: value => storage.set('log', value),
    }, signal)
    const local = { ...device, storage, playbackLog: log }
    let expired = false
    const current = () => !signal.aborted && !expired && verified
    const requests = new AbortController()
    signal.addEventListener('abort', () => requests.abort(), { once: true })
    const data = sessionData(server.data(Object.freeze({ owner, current }), log), current, requests.signal, original)
    const books = createBookSync(native.changes, data, local, () => signal.aborted || expired || !original ? undefined : owner)
    const downloads = createIphoneDownloads(native.downloads, local, signal)
    const player = createIphonePlayer(native, log, downloads.copiesKnown, books, signal)
    active = {
      auth, user, generation, verified, original, player, device: local, downloads, books: native.books,
      data: withLocalCopy(data, local),
      async expire() {
        expired = true
        requests.abort()
        if (player.getState().book) player.stop()
        if (original) await native.books.disconnect()
      },
    }
    return active
  }

  async function close(forget?: string) {
    const wasActive = !!lifetime
    dispose()
    if (forget) {
      await bridge.prepare(forget)
      if (!(await auth.signOut()).ok) throw new Error('Sign-out incomplete')
      const storage = libraryStorage(records, forget)
      const keep = (key: string) => key === 'ready' || key === 'log'
      forgetLibrary(storage, keep)
      if (storage.keys().some(key => !keep(key))) throw new Error('Library not cleared')
    }
    await bridge.close(forget)
    // Replace Amplify's entire JS realm before another login. Even a token
    // refresh already in flight cannot write to the next session's storage.
    if (wasActive || forget) await restart?.()
  }

  return {
    auth, device, open, close, dispose, pending: bridge.pending,
    lock() { dispose(); return bridge.lock() },
    offlineUser: offlineUser ?? session.offlineUser,
    get player() {
      if (!active) throw new Error('No active player')
      return active.player
    },
  } satisfies Phone & Pick<Services, 'player'>
}
