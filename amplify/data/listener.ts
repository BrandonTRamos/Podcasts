import { isObject } from '../feeds/isObject.js'

/** AppSync supplies the Cognito identity outside the client's arguments. */
export interface ListenerEvent {
  identity?: unknown
}

export function listenerIdOf({ identity }: ListenerEvent): string {
  if (isObject(identity) && isListenerId(identity.sub) && isObject(identity.claims) && identity.claims.sub === identity.sub) {
    return identity.sub
  }
  throw new Error('A TinCan account is required')
}

/** A single Cognito sub. Never interpret a missing, composite or malformed value as a library. */
export function isListenerId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
}

/** IAM callers bypass model authorization. Leave legacy rows for the verified migration. */
export function hasListener<T extends { listenerId?: string | null }>(row: T | null | undefined): row is T & { listenerId: string } {
  return isListenerId(row?.listenerId)
}
