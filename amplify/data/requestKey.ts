import { createHash } from 'node:crypto'

// One pending slot per normalized feed and listener. The phone watches the
// random attempt within this slot: an old result cannot settle a new request.
export function requestKey(owner: string, feedUrl: string) {
  return createHash('sha256').update(JSON.stringify([owner, feedUrl])).digest('hex')
}
