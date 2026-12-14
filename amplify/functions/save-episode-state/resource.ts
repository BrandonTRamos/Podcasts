import { defineFunction } from '@aws-amplify/backend'

export const saveEpisodeStateFunction = defineFunction({
  name: 'save-episode-state',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
})
