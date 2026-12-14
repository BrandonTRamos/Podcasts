import { defineBackend } from '@aws-amplify/backend'
import { AspectPriority, Aspects, CfnResource, Stack } from 'aws-cdk-lib'
import { Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam'
import { EventSourceMapping, FilterCriteria, FilterRule, StartingPosition } from 'aws-cdk-lib/aws-lambda'
import { backendFunctions, defineAlerts, deploymentType, readAlertsConfig } from './alerts/alerts'
import { auth } from './auth/resource'
import { subject } from './data/identity'
import { secureModels } from './data/resolvers'
import { data } from './data/resource'
import type { Model } from './data/tables'
import { hourlyFunction } from './functions/hourly/resource'
import { ingestFeedFunction } from './functions/ingest-feed/resource'
import { keepEpisodeFunction } from './functions/keep-episode/resource'
import { libraryFunction } from './functions/library/resource'
import { previewPodcastFunction } from './functions/preview-podcast/resource'
import { publishedChaptersFunction } from './functions/published-chapters/resource'
import { refreshFeedsFunction } from './functions/refresh-feeds/resource'
import { searchEpisodesFunction } from './functions/search-episodes/resource'
import { searchPodcastsFunction } from './functions/search-podcasts/resource'
import { subscribeFunction } from './functions/subscribe/resource'
import { topPodcastsFunction } from './functions/top-podcasts/resource'
import { transcriptFunction } from './functions/transcript/resource'
import { unsubscribeFunction } from './functions/unsubscribe/resource'
import { writeModelFunction } from './functions/write-model/resource'
import { raiseNodeVersion } from './runtime/runtime'

const backend = defineBackend({
  auth,
  data,
  writeModelFunction,
  libraryFunction,
  hourlyFunction,
  subscribeFunction,
  unsubscribeFunction,
  ingestFeedFunction,
  refreshFeedsFunction,
  searchPodcastsFunction,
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

if (deploymentType(backend.stack) === 'sandbox') backend.addOutput({ custom: { librarySandbox: true } })

const { graphqlApi, cfnResources } = backend.data.resources
// Sandbox defaults allow replacing a table on index changes. The isolation
// rehearsal, like production, must add each index in place or fail.
Aspects.of(backend.stack).add({
  visit(node) {
    if (node instanceof CfnResource && node.cfnResourceType === 'Custom::AmplifyDynamoDBTable') {
      node.addPropertyOverride('replaceTableUponGsiUpdate', false)
      node.addPropertyOverride('allowDestructiveGraphqlSchemaUpdates', false)
    }
  },
}, { priority: AspectPriority.DEFAULT + 1 })
const writer = graphqlApi.addLambdaDataSource('PrivateWrites', backend.writeModelFunction.resources.lambda)
const library = graphqlApi.addLambdaDataSource('BookAccess', backend.libraryFunction.resources.lambda)
secureModels(cfnResources, writer, library)
const original = process.env.TINCAN_LEGACY_SUB
for (const worker of [backend.libraryFunction, backend.writeModelFunction]) {
  worker.addEnvironment('TINCAN_LEGACY_SUB', original ? subject(original) : '')
}

type Worker = typeof backend.libraryFunction
function access(worker: Worker, grants: Partial<Record<Model, string[]>>, mutations: string[] = []) {
  const lambda = worker.resources.lambda
  if (mutations.length) {
    worker.addEnvironment('DATA_URL', cfnResources.cfnGraphqlApi.attrGraphQlUrl)
    graphqlApi.grantMutation(lambda, ...mutations)
  }
  for (const [model, operations] of Object.entries(grants)) {
    // Amplify's table name. Referring to the nested stack's output would
    // cycle: its resolvers depend on this Lambda via PrivateWrites.
    const name = `${model}-${graphqlApi.apiId}-NONE`
    const arn = backend.stack.formatArn({ service: 'dynamodb', resource: 'table', resourceName: name })
    worker.addEnvironment(`TABLE_${model}`, name)
    lambda.addToRolePolicy(new PolicyStatement({
      actions: operations.map(operation => `dynamodb:${operation}`),
      resources: [arn, ...(operations.includes('Query') ? [`${arn}/index/byOwner`] : [])],
    }))
  }
}
const get = ['GetItem']
const lookup = ['GetItem', 'Scan']
const write = ['GetItem', 'PutItem', 'DeleteItem', 'ConditionCheckItem']
const refresh = ['updatePodcast', 'createEpisode', 'updateEpisode']
access(backend.writeModelFunction, {
  Podcast: write, Episode: write, EpisodeState: write, BookState: ['GetItem', 'PutItem', 'ConditionCheckItem'],
  Category: write, SubscribeRequest: [...write, 'UpdateItem'],
})
access(backend.libraryFunction, { EpisodeState: get, BookState: get }, [
  'createCategory', 'updateCategory', 'deleteCategory', 'updatePodcast',
  'createEpisodeState', 'updateEpisodeState', 'createBookState', 'updateBookState',
])
access(backend.subscribeFunction, { Podcast: ['Scan'], SubscribeRequest: get }, ['createSubscribeRequest', 'deleteSubscribeRequest'])
access(backend.ingestFeedFunction, { Podcast: lookup, Episode: get, SubscribeRequest: get }, [...refresh, 'createPodcast', 'updateSubscribeRequest'])
access(backend.unsubscribeFunction, { Podcast: get, Episode: lookup, EpisodeState: lookup }, ['updatePodcast', 'deletePodcast', 'deleteEpisode', 'deleteEpisodeState'])
access(backend.hourlyFunction, { Podcast: lookup, Episode: lookup }, refresh)
access(backend.refreshFeedsFunction, { Podcast: get, Episode: lookup }, refresh)
access(backend.keepEpisodeFunction, { Podcast: get, Episode: get }, ['createEpisode', 'updateEpisode'])
access(backend.searchEpisodesFunction, { Podcast: get })
access(backend.publishedChaptersFunction, { Episode: get })
access(backend.transcriptFunction, { Episode: get })
access(backend.searchPodcastsFunction, { Podcast: ['Query'] })
access(backend.topPodcastsFunction, { Podcast: ['Query'] })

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

// A failed run is not retried: the next hourly run is the retry. Lambda's
// default of two retries would fetch every feed again for one failing podcast.
backend.hourlyFunction.resources.lambda.configureAsyncInvoke({ retryAttempts: 0 })

// Cost and failure alerts, emailed to the owner (amplify/alerts/alerts.ts).
// Every backend function is covered, including ones added later.
const alerts = readAlertsConfig(process.env, deploymentType(backend.stack))
if (alerts) defineAlerts(backend.createStack('alerts'), { ...alerts, functions: backendFunctions(backend.stack) })
