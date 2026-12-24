import { defineFunction } from '@aws-amplify/backend'

export const adSkippingEligibilityFunction = defineFunction({
  name: 'ad-skipping-eligibility',
  entry: './handler.ts',
  resourceGroupName: 'data',
})
