import { Stack } from 'aws-cdk-lib'
import { Match, Template } from 'aws-cdk-lib/assertions'
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam'
import { expect, test } from 'vitest'
import { definePreparedAudio, readEpisodeOwners } from './resources'

test('the private storage stack has no client grants, blocks overwrites and expires both audio and ready rows', () => {
  const stack = new Stack()
  definePreparedAudio(stack)
  const template = Template.fromStack(stack)
  expect(template.findResources('AWS::IAM::Policy')).toEqual({})
  template.hasResourceProperties('AWS::S3::Bucket', {
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
    },
    VersioningConfiguration: { Status: 'Enabled' },
    LifecycleConfiguration: { Rules: Match.arrayWith([Match.objectLike({ ExpirationInDays: 30, Status: 'Enabled' })]) },
  })
  template.hasResourceProperties('AWS::S3::BucketPolicy', {
    PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
      Effect: 'Deny', Action: 's3:PutObject', Condition: { Null: { 's3:if-none-match': 'true' } },
    })]) },
  })
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    KeySchema: [{ AttributeName: 'listenerId', KeyType: 'HASH' }, { AttributeName: 'episodeId', KeyType: 'RANGE' }],
    TimeToLiveSpecification: { AttributeName: 'expires', Enabled: true },
  })
})

test.each(['publisher', 'reader'] as const)('the %s role can only access one Library and its required operations', access => {
  const stack = new Stack()
  const audio = definePreparedAudio(stack)
  const role = new Role(stack, 'TestRole', { assumedBy: new ServicePrincipal('lambda.amazonaws.com') })
  const owner = '11111111-1111-1111-1111-111111111111'
  expect(() => audio.grant(role, '*', access)).toThrow()
  audio.grant(role, owner, access)
  const template = Template.fromStack(stack)
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: { Statement: Match.arrayEquals([
      Match.objectLike({
        Effect: 'Allow', Action: access === 'publisher' ? ['s3:PutObject', 's3:GetObject'] : ['s3:GetObject', 's3:GetObjectVersion'],
        Resource: { 'Fn::Join': ['', [Match.anyValue(), '/' + owner + '/*']] },
      }),
      Match.objectLike({
        Effect: 'Allow', Action: access === 'publisher' ? ['dynamodb:GetItem', 'dynamodb:PutItem'] : ['dynamodb:GetItem', 'dynamodb:Query'],
        Condition: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [owner] } },
      }),
    ]) },
  })
})

test('the playback resolver can batch read just Episode identities and ownership', () => {
  const episodes = 'arn:aws:dynamodb:us-east-1:123456789012:table/Episode'
  expect(readEpisodeOwners(episodes).toStatementJson()).toEqual({
    Effect: 'Allow', Action: 'dynamodb:BatchGetItem', Resource: episodes,
    Condition: {
      'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['id', 'listenerId'] },
      Null: { 'dynamodb:Attributes': 'false' },
    },
  })
})
