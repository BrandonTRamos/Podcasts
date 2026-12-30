import { Stack } from 'aws-cdk-lib'
import { PolicyStatement } from 'aws-cdk-lib/aws-iam'
import type { ITable } from 'aws-cdk-lib/aws-dynamodb'
import type { IFunction } from 'aws-cdk-lib/aws-lambda'
import { isListenerId } from '../data/listener'

interface Catalog {
  gate: ITable
  recordings: ITable
  episodes: ITable
  podcasts: ITable
}

/** The disk and its login belong to a retained stack in the same deployment.
 * The refresh function has no access to the login or worker binaries. */
export function favoriteDispatcher(
  fn: IFunction, catalog: Catalog, owner: string, config: { instance: string, table: string, index: string },
) {
  if (!isListenerId(owner)) throw new Error('Expected a single worker account')
  const stack = Stack.of(fn)
  const allow = (actions: string[], resources: string[], keys?: string[], fields?: string[]) =>
    fn.grantPrincipal.addToPrincipalPolicy(new PolicyStatement({
      actions, resources,
      conditions: keys || fields ? {
        'ForAllValues:StringEquals': {
          ...(keys && { 'dynamodb:LeadingKeys': keys }),
          ...(fields && { 'dynamodb:Attributes': fields }),
        },
        ...(fields && { Null: { 'dynamodb:Attributes': 'false' } }),
      } : undefined,
    }))
  const { instance, table, index } = config
  const { gate, episodes, podcasts, recordings } = catalog
  const get = 'dynamodb:GetItem'
  const check = 'dynamodb:ConditionCheckItem'
  allow([get, 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:Query'],
    [stack.formatArn({ service: 'dynamodb', resource: 'table', resourceName: table })], [owner])
  allow([get, check], [gate.tableArn], ['pilot'])
  allow([get, check], [recordings.tableArn], [owner], ['listenerId', 'episodeId'])
  allow(['dynamodb:Query'], [episodes.tableArn + '/index/' + index], [owner], ['id', 'listing', 'listenerId', 'podcastId', 'publishedAt'])
  allow([get, check], [episodes.tableArn], undefined, ['id', 'listenerId', 'listing', 'podcastId', 'publishedAt', 'enclosureUrl', 'title'])
  allow([get, check], [podcasts.tableArn], undefined, ['id', 'listenerId', 'favoriteOrder', 'feedUrl', 'title'])
  allow(['ec2:DescribeInstances'], ['*'])
  allow(['ec2:StartInstances', 'ec2:StopInstances'], [stack.formatArn({ service: 'ec2', resource: 'instance', resourceName: instance })])
  return {
    FAVORITE_JOBS_TABLE: table, FAVORITE_INSTANCE_ID: instance, EPISODES_DATE_INDEX: index,
    AD_SKIPPING_GATE_TABLE: gate.tableName, PREPARED_AUDIO_LISTENER_ID: owner, PREPARED_AUDIO_TABLE: recordings.tableName,
    PLAYBACK_EPISODES_TABLE: episodes.tableName, PODCASTS_TABLE: podcasts.tableName,
  }
}
