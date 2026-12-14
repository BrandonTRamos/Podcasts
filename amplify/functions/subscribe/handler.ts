import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createSubscribeHandler } from '../../feeds/subscribe'

export const handler: Schema['subscribe']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createSubscribeHandler({ store })(event)
}
