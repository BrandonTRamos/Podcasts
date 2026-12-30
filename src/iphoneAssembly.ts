import { accountStorage, adoptDeviceRecords } from './deviceAccount'
import { createBookSync } from './iphoneBookSync'
import { createIphoneDownloads } from './iphoneDownloads'
import { createIphoneLog } from './iphoneLog'
import { createIphonePlayer } from './iphonePlayer'
import { createIphoneSession } from './iphoneSession'
import type { NativeBridge } from './native/bridge'
import { refusal } from './native/calls'
import { migrateSkip } from './playerSettings'
import type { TextStore } from './playbackLog'
import type { Device, DeviceStorage, PlaybackLog, Services } from './services'

/**
 * Puts the iPhone app's services together, on a native bridge that is either
 * the real one (`iphoneServices.ts`) or a fake (`fakeIphoneServices`). So
 * nothing here may import Capacitor or Amplify.
 *
 * Only the session is given `bridge.tokens`.
 */
export function assembleIphoneServices({
  bridge: { tokens, ...bridge },
  device: anyDevice,
  legacySettings,
  logText,
  backend,
}: {
  bridge: NativeBridge
  /** The playback log is made here. */
  device: Omit<Device, 'playbackLog'>
  legacySettings: Pick<DeviceStorage, 'get' | 'remove'>
  /** Where the playback log is stored. */
  logText: TextStore
  /** Makes what asks for the tokens. Nothing may ask before this: the session's `storage` has to be in use first. */
  backend: (session: ReturnType<typeof createIphoneSession>, log: PlaybackLog) => Pick<Services, 'auth' | 'data'>
}): Services {
  const playbackLog = createIphoneLog(bridge.log, logText)
  const session = createIphoneSession(tokens, playbackLog)
  const { auth, data } = backend(session, playbackLog)
  const device = {
    ...session.withWaiting({ ...anyDevice, playbackLog }),
    get storage() { return accountStorage(anyDevice.storage, session.owner()) },
  }
  const bookSync = createBookSync(bridge.changes, data, {
    watchConnectivity: device.watchConnectivity,
    isOnline: () => session.confirmed() && device.isOnline(),
  }, session.owner)
  const downloads = createIphoneDownloads(bridge.downloads, device)
  const player = createIphonePlayer(bridge, playbackLog, downloads.copiesKnown, bookSync, device, anyDevice.storage)
  // Reconnect may verify while the listener is still using the app. Only
  // adopt after the old library has unmounted and stopped writing its cache.
  let verifiedListener: string | undefined
  async function upgradeReady() {
    const owner = session.owner()
    if (!owner || !session.confirmed() || !device.isOnline() || !auth.originalListener ||
        anyDevice.storage.get('legacyAdopted')) return false
    if (verifiedListener === owner) return true
    const original = await auth.originalListener().catch(() => undefined)
    if (original !== owner || session.owner() !== owner || !session.confirmed()) return false
    verifiedListener = owner
    return true
  }

  return {
    upgradeReady,
    canSync: session.confirmed,
    listenerId: session.owner,
    setAutomaticAdSkipping: bridge.audio.setAutomaticAdSkipping,
    async prepareAccount() {
      const previous = await session.pendingCleanup()
      const owner = session.owner()
      if (previous) {
        verifiedListener = undefined
        await player.bindAccount(undefined)
        await downloads.clear(previous)
        await bridge.changes.forget({ owner: previous, includeBooks: true })
        const records = accountStorage(anyDevice.storage, previous)
        migrateSkip(records, anyDevice.storage)
        for (const key of records.keys()) records.remove(key)
        await playbackLog.clear()
        await bridge.books.bindAccount({ clearing: previous })
        await session.cleaned()
      }
      const adoptLegacy = await upgradeReady()
      if (owner && adoptLegacy) {
        adoptDeviceRecords(anyDevice.storage, legacySettings, owner)
        await bridge.changes.adoptLegacy({ owner })
      }
      // Before the first private session even the playback log may contain
      // unassigned episode IDs. Retain only this page’s startup lines.
      if (auth.originalListener && !anyDevice.storage.get('privateLog')) {
        if (!adoptLegacy) await playbackLog.clear(true)
        anyDevice.storage.set('privateLog', 'true')
      }
      await bridge.books.bindAccount({ owner, adoptLegacy })
      await downloads.bindAccount(owner, adoptLegacy)
      if (adoptLegacy) anyDevice.storage.set('legacyAdopted', 'true')
      await player.bindAccount(owner)
      return { known: !!owner }
    },
    books: bridge.books,
    auth: session.withTokens(auth, () => player.bindAccount(undefined), device.isOnline),
    data,
    player,
    placeAudioOutput(placement) {
      bridge.audioOutput.place(placement).catch((error: unknown) => playbackLog.record(`output picker unavailable: ${refusal(error)}`))
    },
    device,
    downloads,
  }
}
