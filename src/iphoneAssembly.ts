import { createIphoneDownloads } from './iphoneDownloads'
import { createIphoneLog } from './iphoneLog'
import { createIphonePlayer } from './iphonePlayer'
import { createIphoneSession } from './iphoneSession'
import type { NativeBridge } from './native/bridge'
import type { TextStore } from './playbackLog'
import type { Device, PlaybackLog, Services } from './services'

/** Makes what asks for the tokens. Nothing may ask before this: the session's `storage` has to be in use first. */
export type Backend = (session: ReturnType<typeof createIphoneSession>, log: PlaybackLog) => Pick<Services, 'auth' | 'data'>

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
  backend: Backend
}): Services {
  const playbackLog = createIphoneLog(bridge.log, logText)
  const session = createIphoneSession(tokens, playbackLog)
  const { auth, data } = backend(session, playbackLog)
  const device = { ...anyDevice, playbackLog }
  const downloads = createIphoneDownloads(bridge.downloads, device)
  return {
    auth: session.withTokens(auth),
    data,
    player: createIphonePlayer(bridge, playbackLog, downloads.copiesKnown),
    device: session.withWaiting(device),
    downloads,
  }
}
