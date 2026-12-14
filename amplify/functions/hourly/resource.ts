import { defineFunction } from '@aws-amplify/backend'
import { FIRST_INGEST_EPISODE_LIMIT } from '../ingest-feed/resource'

export const hourlyFunction = defineFunction({
  name: 'hourly', resourceGroupName: 'data', timeoutSeconds: 900, schedule: 'every 1h',
  environment: { EPISODE_LIMIT: String(FIRST_INGEST_EPISODE_LIMIT) },
})
