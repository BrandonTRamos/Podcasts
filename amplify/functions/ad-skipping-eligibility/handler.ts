import { adSkippingOwner } from '../../data/adSkipping'
import { listenerIdOf, type ListenerEvent } from '../../data/listener'

export async function handler(event: ListenerEvent) {
  return listenerIdOf(event) === await adSkippingOwner()
}
