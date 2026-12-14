import { registerPlugin } from '@capacitor/core'
import type { NativeTokens, KeychainItem } from './tokens'

/** A replaced page cannot put back a refresh that finished after its listener left. */
export function capacitorTokens(page: string, joined: Promise<void>): NativeTokens {
  const plugin = registerPlugin<{
    read(options: { page: string }): Promise<KeychainItem>
    write(options: { page: string; item: string }): Promise<void>
  }>('Tokens')
  return {
    read: async () => { await joined; return plugin.read({ page }) },
    write: async options => { await joined; return plugin.write({ ...options, page }) },
  }
}
