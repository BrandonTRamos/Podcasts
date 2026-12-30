import { defineBackend } from '@aws-amplify/backend'
import { Stack } from 'aws-cdk-lib'
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb'
import { Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam'
import { EventSourceMapping, FilterCriteria, FilterRule, StartingPosition } from 'aws-cdk-lib/aws-lambda'
import { Schedule, ScheduleExpression, ScheduleTargetInput } from 'aws-cdk-lib/aws-scheduler'
import { LambdaInvoke } from 'aws-cdk-lib/aws-scheduler-targets'
import { backendFunctions, defineAlerts, deploymentType, readAlertsConfig } from './alerts/alerts'
import { auth } from './auth/resource'
import { data } from './data/resource'
import { preparedPlaybackFunction } from './functions/prepared-playback/resource'
import { adSkippingEligibilityFunction } from './functions/ad-skipping-eligibility/resource'
import { ingestFeedFunction } from './functions/ingest-feed/resource'
import { keepEpisodeFunction } from './functions/keep-episode/resource'
import { organizeLibraryFunction } from './functions/organize-library/resource'
import { previewPodcastFunction } from './functions/preview-podcast/resource'
import { publishedChaptersFunction } from './functions/published-chapters/resource'
import { refreshFeedsFunction } from './functions/refresh-feeds/resource'
import { saveBookStateFunction } from './functions/save-book-state/resource'
import { saveEpisodeStateFunction } from './functions/save-episode-state/resource'
import { searchEpisodesFunction } from './functions/search-episodes/resource'
import { searchPodcastsFunction } from './functions/search-podcasts/resource'
import { subscribeFunction } from './functions/subscribe/resource'
import { topPodcastsFunction } from './functions/top-podcasts/resource'
import { transcriptFunction } from './functions/transcript/resource'
import { unsubscribeFunction } from './functions/unsubscribe/resource'
import { favoriteHost, workerSettings } from './favoriteJobs/host'
import { favoriteDispatcher } from './favoriteJobs/resources'
import { definePreparedAudio, readEpisodeOwners } from './preparedAudio/resources'
import { raiseNodeVersion } from './runtime/runtime'

const backend = defineBackend({
  auth,
  data,
  adSkippingEligibilityFunction,
  preparedPlaybackFunction,
  subscribeFunction,
  unsubscribeFunction,
  ingestFeedFunction,
  organizeLibraryFunction,
  refreshFeedsFunction,
  searchPodcastsFunction,
  saveBookStateFunction,
  saveEpisodeStateFunction,
  searchEpisodesFunction,
  keepEpisodeFunction,
  publishedChaptersFunction,
  transcriptFunction,
  topPodcastsFunction,
  previewPodcastFunction,
})

// Functions' Node version: see amplify/runtime/runtime.ts.
raiseNodeVersion(backend.stack)

const { cfnUserPool, cfnIdentityPool } = backend.auth.resources.cfnResources

// Only an admin can create accounts: there is no self-sign-up.
cfnUserPool.adminCreateUserConfig = { allowAdminCreateUserOnly: true }

// No guest (unauthenticated) identities.
cfnIdentityPool.allowUnauthenticatedIdentities = false

// Empty by default. Only the operator can set the pilot row documented in data/adSkipping.ts.
// Keep it outside the data schema and the library functions' IAM grants.
const eligibility = backend.adSkippingEligibilityFunction
const gate = new Table(Stack.of(eligibility.resources.lambda), 'AdSkippingGate', {
  partitionKey: { name: 'id', type: AttributeType.STRING },
  billingMode: BillingMode.PAY_PER_REQUEST,
})
gate.grant(eligibility.resources.lambda, 'dynamodb:GetItem')
eligibility.addEnvironment('AD_SKIPPING_GATE_TABLE', gate.tableName)

// Deployment scope only narrows IAM. The live gate and Episode owner are rechecked on every grant.
const playbackScope = process.env.PREPARED_AUDIO_LISTENER_ID
if (playbackScope) {
  const playback = backend.preparedPlaybackFunction
  const reader = playback.resources.lambda
  const audio = definePreparedAudio(Stack.of(reader))
  const episodes = backend.data.resources.tables['Episode']
  audio.grant(reader, playbackScope, 'reader')
  gate.grant(reader, 'dynamodb:GetItem')
  episodes.grant(reader, 'dynamodb:GetItem')
  reader.grantPrincipal.addToPrincipalPolicy(readEpisodeOwners(episodes.tableArn))
  playback.addEnvironment('AD_SKIPPING_GATE_TABLE', gate.tableName)
  playback.addEnvironment('PLAYBACK_EPISODES_TABLE', episodes.tableName)
  playback.addEnvironment('PREPARED_AUDIO_TABLE', audio.table.tableName)
  playback.addEnvironment('PREPARED_AUDIO_BUCKET', audio.bucket.bucketName)

  if (deploymentType(backend.stack) === 'branch' && process.env.AWS_BRANCH === 'main') {
    const settings = workerSettings(process.env)
    if (settings) {
      const refresh = backend.refreshFeedsFunction
      const config = favoriteDispatcher(refresh.resources.lambda, {
        gate, episodes, podcasts: backend.data.resources.tables['Podcast'], recordings: audio.table,
      }, playbackScope, favoriteHost(backend.stack, playbackScope, settings))
      for (const [key, value] of Object.entries(config)) refresh.addEnvironment(key, value)
    }
  }
}

// Each new subscribe request starts the background ingest, through the request
// table's stream. Requests expire a day after they are made. A few are ingested
// at once, so an OPML import of many feeds is not ingested one after another.
const requestTable = backend.data.resources.tables['SubscribeRequest']
backend.data.resources.cfnResources.amplifyDynamoDbTables['SubscribeRequest'].timeToLiveAttribute = {
  attributeName: 'expiresAt',
  enabled: true,
}
const ingestFeedLambda = backend.ingestFeedFunction.resources.lambda
const streamPolicy = new Policy(Stack.of(requestTable), 'IngestFeedStreamPolicy', {
  statements: [
    new PolicyStatement({
      actions: ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:ListStreams'],
      resources: [requestTable.tableStreamArn!],
    }),
  ],
})
ingestFeedLambda.role?.attachInlinePolicy(streamPolicy)
const streamMapping = new EventSourceMapping(Stack.of(requestTable), 'IngestFeedStreamMapping', {
  target: ingestFeedLambda,
  eventSourceArn: requestTable.tableStreamArn,
  startingPosition: StartingPosition.LATEST,
  batchSize: 1,
  parallelizationFactor: 4,
  retryAttempts: 2,
  filters: [FilterCriteria.filter({ eventName: FilterRule.isEqual('INSERT') })],
})
streamMapping.node.addDependency(streamPolicy)

// Keep Amplify's hourly schedule path and timing. Only the scheduler sends this
// payload. AppSync places a listener's input under arguments, never at the root.
const refreshLambda = backend.refreshFeedsFunction.resources.lambda
new Schedule(refreshLambda, 'schedule-0', {
  schedule: ScheduleExpression.cron({ minute: '0', hour: '*/1' }),
  target: new LambdaInvoke(refreshLambda, { input: ScheduleTargetInput.fromObject({ source: 'tincan.hourly' }) }),
})

// A failed run is not retried: the next hourly run is the retry. Lambda's
// default of two retries would fetch every feed again for one failing podcast.
refreshLambda.configureAsyncInvoke({ retryAttempts: 0 })

// Cost and failure alerts, emailed to the owner (amplify/alerts/alerts.ts).
// Every backend function is covered, including ones added later.
const alerts = readAlertsConfig(process.env, deploymentType(backend.stack))
if (alerts) defineAlerts(backend.createStack('alerts'), { ...alerts, functions: backendFunctions(backend.stack) })
