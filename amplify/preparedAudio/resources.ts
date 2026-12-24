import { Duration, type Stack } from 'aws-cdk-lib'
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb'
import { AnyPrincipal, Effect, type IGrantable, PolicyStatement } from 'aws-cdk-lib/aws-iam'
import { BlockPublicAccess, Bucket, BucketEncryption, ObjectOwnership } from 'aws-cdk-lib/aws-s3'
import { isListenerId } from '../data/listener'
import { retentionDays } from './audio'

/** Standalone until the worker and delivery service opt in. No Cognito or public grants. */
export function definePreparedAudio(stack: Stack) {
  const bucket = new Bucket(stack, 'PrivateAudio', {
    blockPublicAccess: BlockPublicAccess.BLOCK_ALL, objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
    encryption: BucketEncryption.S3_MANAGED, enforceSSL: true, versioned: true,
    lifecycleRules: [{
      expiration: Duration.days(retentionDays),
      // Versioned expiration leaves a delete marker. Remove the underlying bytes too.
      noncurrentVersionExpiration: Duration.days(1),
    }, { expiredObjectDeleteMarker: true }],
  })
  bucket.addToResourcePolicy(new PolicyStatement({
    principals: [new AnyPrincipal()], effect: Effect.DENY,
    actions: ['s3:PutObject'], resources: [bucket.arnForObjects('*')],
    conditions: { Null: { 's3:if-none-match': 'true' } },
  }))
  const table = new Table(stack, 'PreparedRecordings', {
    partitionKey: { name: 'listenerId', type: AttributeType.STRING },
    sortKey: { name: 'episodeId', type: AttributeType.STRING },
    timeToLiveAttribute: 'expires', billingMode: BillingMode.PAY_PER_REQUEST,
  })
  function grant(role: IGrantable, listenerId: string, access: 'publisher' | 'reader') {
    if (!isListenerId(listenerId)) throw new Error('A single Listener is required')
    const publish = access === 'publisher'
    role.grantPrincipal.addToPrincipalPolicy(new PolicyStatement({
      // HeadObject requires GetObject. Only the reader can sign version-specific GETs.
      actions: publish ? ['s3:PutObject', 's3:GetObject'] : ['s3:GetObject', 's3:GetObjectVersion'],
      resources: [bucket.arnForObjects(listenerId + '/*')],
    }))
    role.grantPrincipal.addToPrincipalPolicy(new PolicyStatement({
      actions: publish ? ['dynamodb:GetItem', 'dynamodb:PutItem'] : ['dynamodb:GetItem'], resources: [table.tableArn],
      conditions: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [listenerId] } },
    }))
  }
  return { bucket, table, grant }
}
