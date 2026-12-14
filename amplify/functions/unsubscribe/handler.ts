import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { amplifyFeedStore } from '../../feeds/amplifyFeedStore'
import { createUnsubscribeHandler } from '../../feeds/unsubscribe'

export const handler: Schema['unsubscribe']['functionHandler'] = (event) => {
  const store = amplifyFeedStore(caller(event))
  return createUnsubscribeHandler({ store })(event)
}
