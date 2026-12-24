import { adSkippingEligible } from '../../data/adSkipping'
import { listenerIdOf, type ListenerEvent } from '../../data/listener'

export async function handler(event: ListenerEvent) {
  return adSkippingEligible(listenerIdOf(event))
}
