import { defineFunction } from '@aws-amplify/backend'

/** The `previewPodcast` query: fetches a public RSS feed and returns its metadata, description, and newest episodes without storing anything. */
export const previewPodcastFunction = defineFunction({
  name: 'preview-podcast',
  entry: './handler.ts',
  // Lives in the data stack with the rest of the AppSync resolvers; stores nothing in DynamoDB.
  resourceGroupName: 'data',
  // As long as AppSync waits for it: the feed is given 15 seconds to answer, and a long one takes a while to read.
  timeoutSeconds: 30,
  // A feed with thousands of episodes runs to tens of megabytes, held whole and again as parsed.
  memoryMB: 1024,
})
