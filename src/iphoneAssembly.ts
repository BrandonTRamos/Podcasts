import { accountStorage } from './deviceAccount'
import { createBookSync } from './iphoneBookSync'
import { createIphoneDownloads } from './iphoneDownloads'
import { createIphoneLog } from './iphoneLog'
import { createIphonePlayer } from './iphonePlayer'
import { createIphoneSession } from './iphoneSession'
import type { NativeBridge } from './native/bridge'
import type { TextStore } from './playbackLog'
import type { Device, PlaybackLog, Services } from './services'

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
  logText,
  backend,
}: {
  bridge: NativeBridge
  /** The playback log is made here. */
  device: Omit<Device, 'playbackLog'>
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
  const player = createIphonePlayer(bridge, playbackLog, downloads.copiesKnown, bookSync, device)
  return {
    canSync: session.confirmed,
    accountOwner: session.owner,
    async prepareAccount() {
      const previous = await session.pendingCleanup()
      const owner = session.owner()
      if (previous) {
        await player.bindAccount(undefined)
        await downloads.clear(previous)
        await bridge.changes.forget({ owner: previous, includeBooks: !owner })
        const records = accountStorage(anyDevice.storage, previous)
        for (const key of records.keys()) records.remove(key)
        await playbackLog.clear()
        await bridge.books.bindAccount({ clearing: previous })
        await session.cleaned()
      }
      await bridge.books.bindAccount({ owner })
      await downloads.bindAccount(owner)
      await player.bindAccount(owner)
      return !!owner
    },
    books: bridge.books,
    auth: session.withTokens(auth, () => player.bindAccount(undefined)),
    data,
    player,
    device,
    downloads,
  }
}
