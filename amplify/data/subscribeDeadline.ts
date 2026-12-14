/** Longer than a full ingest invocation. A timed-out client can request a fresh attempt without waiting for TTL. */
export const SUBSCRIBE_DEADLINE_MS = 10 * 60_000

export function abandoned(request: { createdAt: string; expiresAt: number }, now = Date.now()) {
  return request.expiresAt * 1000 <= now || Date.parse(request.createdAt) <= now - SUBSCRIBE_DEADLINE_MS
}
