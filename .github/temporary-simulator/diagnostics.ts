import type { NativeLog } from '../../src/native/log'

// First-launch cleanup discards the native startup lines. Keep just the
// TokensPlugin status, even if it is consumed by that cleanup read.
export function watchKeychain(log: NativeLog) {
  let failure: string | undefined
  const read = log.read
  log.read = async () => {
    const result = await read()
    for (const { text } of result.lines) {
      const match = /^keychain not (read|written) status=(-?[0-9]{1,10}) unlocked=(true|false)$/.exec(text)
      if (match) failure = 'keychain-' + match[1] + ' status=' + match[2] + ' unlocked=' + match[3]
    }
    return result
  }
  return () => failure
}
