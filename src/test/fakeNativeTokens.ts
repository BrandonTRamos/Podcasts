import type { KeychainItem, NativeTokens } from '../native/tokens'

/** Something to do in place of an answer: throw, or never answer, as when the app ends. */
type Instead = () => unknown

/** Stands in for `TokensPlugin.swift` and the keychain, which outlasts the app. */
export class FakeNativeTokens {
  /** What is in the keychain, or null for nothing. */
  item: string | null = null
  /** How many times it has been asked to write. */
  writes = 0
  /** Everything that has been written, oldest first. */
  readonly written: string[] = []
  /** The keychain can't be read, as before the phone is first unlocked. */
  unreadable = false
  /** The keychain can't be written to. */
  unwritable = false
  /** Done once, on the next write, before it is made. */
  beforeWrite: Instead | null = null
  /** Done once, on the next write, after it has been made. */
  afterWrite: Instead | null = null
  /** Done once, on the next read. What it returns is the answer. */
  insteadOfRead: (() => Promise<KeychainItem>) | null = null

  /** The keychain as one page sees it, until that page is no longer open. */
  forPage(page: { open: boolean }): NativeTokens {
    const gone = () => new Promise<never>(() => {})
    return {
      read: async () => {
        if (!page.open) return gone()
        const instead = this.insteadOfRead
        this.insteadOfRead = null
        if (instead) return instead()
        if (this.unreadable) throw new Error('Not read')
        return this.item === null ? { found: false } : { found: true, item: this.item }
      },
      write: async ({ item }) => {
        if (!page.open) return gone()
        this.writes += 1
        const before = this.beforeWrite
        this.beforeWrite = null
        await before?.()
        if (this.unwritable) throw new Error('Not written')
        this.item = item
        this.written.push(item)
        const after = this.afterWrite
        this.afterWrite = null
        await after?.()
        if (!page.open) return gone()
      },
    }
  }
}
