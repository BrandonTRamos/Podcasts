import type { Device, DeviceStorage } from './services'

/**
 * The browser's own facilities, as the iPhone app's page has them: local
 * storage and the browser's view of the network. The playback log is the
 * iPhone's own (`iphoneLog.ts`).
 */
export function browserDevice(): Omit<Device, 'playbackLog'> {
  return {
    storage: localStorageRecords('tincan.device.'),
    isOnline: () => navigator.onLine,
    watchConnectivity(listener) {
      window.addEventListener('online', listener)
      window.addEventListener('offline', listener)
      return () => {
        window.removeEventListener('online', listener)
        window.removeEventListener('offline', listener)
      }
    },
  }
}

/** Player settings predating private libraries have standalone keys. */
export function legacyPlayerSettings(): Pick<DeviceStorage, 'get' | 'remove'> {
  return localStorageRecords('')
}

/**
 * Records in `localStorage` under keys starting with `prefix`, apart from
 * anything else the app keeps there. Storage can be unavailable (private
 * browsing, or blocked): reads then find nothing.
 */
function localStorageRecords(prefix: string): DeviceStorage {
  const storage = () => {
    try {
      return window.localStorage
    } catch {
      return null
    }
  }
  return {
    get: (key) => storage()?.getItem(prefix + key) ?? null,
    set(key, value) {
      const store = storage()
      if (!store) throw new Error('No local storage')
      store.setItem(prefix + key, value)
    },
    remove: (key) => storage()?.removeItem(prefix + key),
    keys() {
      const store = storage()
      if (!store) return []
      const keys: string[] = []
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i)
        if (key?.startsWith(prefix)) keys.push(key.slice(prefix.length))
      }
      return keys
    },
  }
}
