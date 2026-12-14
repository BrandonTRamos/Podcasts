import { defineFunction } from '@aws-amplify/backend'

export const writeModelFunction = defineFunction({
  name: 'write-model', resourceGroupName: 'data', timeoutSeconds: 15,
})
