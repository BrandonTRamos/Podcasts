/**
 * The one item in the iPhone's keychain, where the sign-in tokens are kept
 * (`TokensPlugin.swift`). Only `iphoneSession.ts` may use this. What is in the
 * item must never be in a line of the playback log, nor in an error.
 */
export interface NativeTokens {
  /** Rejects if it can't be read just now. That is never the same as there being none. */
  read(): Promise<KeychainItem>
  /** Puts this in its place, or adds it, in one step: it is never left half written. Calls are done in the order given. */
  write(options: { item: string }): Promise<void>
}

/** Says outright that there is none, so that an answer that has lost its `item` can't be taken for that. */
export type KeychainItem = { found: true; item: string } | { found: false }
