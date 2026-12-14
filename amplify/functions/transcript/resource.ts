import { defineFunction } from '@aws-amplify/backend'

/** The `transcript` query: fetches and reads the transcript an episode's feed points to. */
export const transcriptFunction = defineFunction({
  name: 'transcript',
  entry: './handler.ts',
  resourceGroupName: 'data',
  // The file is given 10 seconds (episodeFiles/fetchFile.ts); this leaves room to look the episode up, read up to 10 MB and answer.
  timeoutSeconds: 20,
})
