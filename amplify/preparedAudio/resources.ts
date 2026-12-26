import { Duration, type Stack } from 'aws-cdk-lib'
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb'
import { AnyPrincipal, Effect, type IGrantable, PolicyStatement } from 'aws-cdk-lib/aws-iam'
import { BlockPublicAccess, Bucket, BucketEncryption, ObjectOwnership } from 'aws-cdk-lib/aws-s3'
import { isListenerId } from '../data/listener.js'
import { retentionDays } from './audio.js'

/** Private prepared audio. The playback resolver alone gets a read grant here. */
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
    for (const statement of storagePermissions(bucket.bucketArn, table.tableArn, listenerId, access)) {
      role.grantPrincipal.addToPrincipalPolicy(statement)
    }
  }
  return { bucket, table, grant }
}

/** Also used by the offline worker policy printer. No access to other partitions or versions. */
export function storagePermissions(bucketArn: string, tableArn: string, listenerId: string, access: 'publisher' | 'reader') {
  if (!isListenerId(listenerId)) throw new Error('A single Listener is required')
  const publish = access === 'publisher'
  return [
    new PolicyStatement({
      // HeadObject requires GetObject. Only the reader can sign version-specific GETs.
      actions: publish ? ['s3:PutObject', 's3:GetObject'] : ['s3:GetObject', 's3:GetObjectVersion'],
      resources: [bucketArn + '/' + listenerId + '/*'],
    }),
    new PolicyStatement({
      actions: publish ? ['dynamodb:GetItem', 'dynamodb:PutItem'] : ['dynamodb:GetItem', 'dynamodb:Query'], resources: [tableArn],
      conditions: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [listenerId] } },
    }),
  ]
}

/** Only the primary key and Listener are needed to exclude removed or transferred episodes. */
export function readEpisodeOwners(tableArn: string) {
  return new PolicyStatement({
    actions: ['dynamodb:BatchGetItem'], resources: [tableArn],
    conditions: {
      'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['id', 'listenerId'] },
      Null: { 'dynamodb:Attributes': 'false' },
    },
  })
}
