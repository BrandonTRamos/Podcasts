import { defineFunction } from '@aws-amplify/backend'

export const preparedPlaybackFunction = defineFunction({
  name: 'prepared-playback',
  entry: './handler.ts',
  resourceGroupName: 'data',
})
