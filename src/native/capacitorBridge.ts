import { registerPlugin } from '@capacitor/core'
import { capability, type NativeBridge } from './bridge'
import { capacitorBooks } from './capacitorBooks'
import { capacitorAudio } from './capacitorAudio'
import { capacitorChanges } from './capacitorChanges'
import { capacitorDownloads } from './capacitorDownloads'
import { capacitorLog } from './capacitorLog'
import { capacitorTokens } from './capacitorTokens'

interface LibraryPlugin {
  join(options: { page: string }): Promise<void>
  verify(options: { page: string; owner: string; generation: string; unsaved?: string }): Promise<{ original: boolean }>
  pending(options: { page: string }): Promise<{ owner?: string }>
  prepare(options: { page: string; owner: string }): Promise<void>
  close(options: { page: string; owner?: string }): Promise<void>
  lock(options: { page: string }): Promise<void>
  open(options: { page: string; owner: string; original: boolean; generation: string; verified: boolean; unsaved?: string }): Promise<void>
}

export function capacitorBridge(): NativeBridge {
  const plugin = registerPlugin<LibraryPlugin>('Library')
  const page = capability()
  const joined = plugin.join({ page })
  return {
    tokens: capacitorTokens(page, joined),
    verify: async (owner, generation, unsaved) => {
      await joined
      return (await plugin.verify({ page, owner, generation, unsaved })).original
    },
    pending: async () => { await joined; return (await plugin.pending({ page })).owner },
    prepare: owner => plugin.prepare({ page, owner }),
    close: owner => plugin.close({ page, owner }),
    lock: () => plugin.lock({ page }),
    async open(owner, original, generation, verified, unsaved) {
      await plugin.open({ page, owner, original, generation, verified, unsaved })
      return {
        books: capacitorBooks(generation, original),
        audio: capacitorAudio(generation),
        changes: capacitorChanges(generation),
        downloads: capacitorDownloads(generation),
        log: capacitorLog(generation),
      }
    },
  }
}
