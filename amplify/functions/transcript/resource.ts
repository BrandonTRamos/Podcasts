import { defineFunction } from '@aws-amplify/backend'

/** The `transcript` query: fetches and reads the transcript an episode's feed points to. */
export const transcriptFunction = defineFunction({
  name: 'transcript',
  entry: './handler.ts',
  // Called by, and calling, the data API: it must live in the data stack to avoid a circular dependency.
  resourceGroupName: 'data',
  // The file is given 10 seconds (episodeFiles/fetchFile.ts); this leaves room to look the episode up, read up to 10 MB and answer.
  timeoutSeconds: 20,
})
