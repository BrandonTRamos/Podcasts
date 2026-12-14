import { defineFunction } from '@aws-amplify/backend'

export const libraryFunction = defineFunction({
  name: 'library', resourceGroupName: 'data', timeoutSeconds: 25,
})
