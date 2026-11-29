import { registerPlugin } from '@capacitor/core'
import type { NativeTokens } from './tokens'

/** `TokensPlugin.swift`, whose `jsName` this must be. */
export function capacitorTokens(): NativeTokens {
  const plugin = registerPlugin<NativeTokens>('Tokens')
  return {
    read: () => plugin.read(),
    write: (options) => plugin.write(options),
  }
}
