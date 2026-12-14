export function subject(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)) {
    throw new Error('Invalid listener')
  }
  return value
}

/** AppSync validates the pool token. An IAM identity has no sub or claims. */
export function caller(event: { identity?: unknown }): string {
  const identity = event.identity as { sub?: unknown; claims?: { sub?: unknown } } | undefined
  const owner = subject(identity?.sub)
  if (identity?.claims?.sub !== owner) throw new Error('Invalid listener')
  return owner
}

export function bookKey(owner: string, bookId: string): string {
  if (!/^[0-9a-f]{64}$/.test(bookId)) throw new Error('Invalid recording')
  if (subject(owner) !== process.env.TINCAN_LEGACY_SUB) throw new Error('Books unavailable')
  return bookId
}
