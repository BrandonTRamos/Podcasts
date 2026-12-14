import { defineFunction } from '@aws-amplify/backend'

export const saveBookStateFunction = defineFunction({
  name: 'save-book-state',
  entry: './handler.ts',
  resourceGroupName: 'data',
  timeoutSeconds: 30,
})
