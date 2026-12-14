import { defineFunction } from '@aws-amplify/backend'

export const organizeLibraryFunction = defineFunction({
  name: 'organize-library',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 10,
})
