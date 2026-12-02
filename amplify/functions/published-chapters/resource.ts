import { defineFunction } from '@aws-amplify/backend'

/** The `publishedChapters` query: fetches and reads the chapters file an episode's feed points to. */
export const publishedChaptersFunction = defineFunction({
  name: 'published-chapters',
  entry: './handler.ts',
  // Called by, and calling, the data API: it must live in the data stack to avoid a circular dependency.
  resourceGroupName: 'data',
  // The file is given 10 seconds (episodeFiles/fetchFile.ts); this leaves room to look the episode up and answer.
  timeoutSeconds: 20,
})
