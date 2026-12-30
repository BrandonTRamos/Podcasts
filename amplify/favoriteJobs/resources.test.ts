import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { App, Stack } from 'aws-cdk-lib'
import { Template } from 'aws-cdk-lib/assertions'
import { Table } from 'aws-cdk-lib/aws-dynamodb'
import { Function, Runtime, Code } from 'aws-cdk-lib/aws-lambda'
import { expect, test } from 'vitest'
import { favoriteHost, workerPackage, workerSettings } from './host'
import { favoriteDispatcher } from './resources'

const owner = '11111111-1111-1111-1111-111111111111'
const settings = {
  Image: 'ami-1234', Vpc: 'vpc-1234', Subnet: 'subnet-1234', Episodes: 'episodes', Podcasts: 'podcasts',
  Recordings: 'recordings', Gate: 'gate', Bucket: 'audio-bucket', Index: 'byPublication',
}

test('one CDK deployment includes the retained host, job table, pinned code and only the existing function', () => {
  const app = new App()
  const backend = new Stack(app, 'Backend')
  const fn = new Function(backend, 'ExistingRefresh', { runtime: Runtime.NODEJS_24_X, handler: 'index.handler', code: Code.fromInline('exports.handler=()=>{}') })
  const table = (key: string) => Table.fromTableName(backend, key, key)
  const worker = favoriteHost(backend, owner, settings)
  const vars = favoriteDispatcher(fn, { gate: table('gate'), recordings: table('recordings'),
    episodes: table('episodes'), podcasts: table('podcasts') }, owner, worker)
  for (const [key, value] of Object.entries(vars)) fn.addEnvironment(key, value)
  const assembly = app.synth()
  expect(assembly.stacks).toHaveLength(2)
  const host = assembly.getStackByName('TinCan-FavoriteAudio')
  expect(assembly.getStackByName('Backend').dependencies.map(d => d.id)).toContain(host.id)
  const template = Template.fromJSON(host.template)
  template.resourceCountIs('AWS::Lambda::Function', 0)
  template.resourceCountIs('AWS::DynamoDB::Table', 1)
  template.resourceCountIs('AWS::EC2::Instance', 1)
  template.resourceCountIs('AWS::EC2::NatGateway', 0)
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/tincan/favorites/release' })
  expect(host.template.Resources.Jobs.DeletionPolicy).toBe('Retain')
  expect(host.template.Resources.Jobs.Properties.StreamSpecification).toBeUndefined()
  expect(host.template.Resources.Worker.Properties).toMatchObject({
    InstanceType: 'm6a.large', InstanceInitiatedShutdownBehavior: 'stop', DisableApiTermination: true,
    MetadataOptions: { HttpTokens: 'required' },
    BlockDeviceMappings: [{ Ebs: { Encrypted: true, VolumeType: 'gp3', VolumeSize: 20 } }],
  })
  expect(host.template.Resources.Firewall.Properties.SecurityGroupIngress).toBeUndefined()
  const script = host.template.Resources.Worker.Properties.UserData['Fn::Base64']
  expect(script).toContain('tincan-guard.service')
  expect(script).toContain('systemctl enable tincan-favorites.service')
  expect(script).not.toContain('cloud-final.service')
  const deployed = Template.fromJSON(assembly.getStackByName('Backend').template)
  deployed.resourceCountIs('AWS::Lambda::Function', 1)
  const text = JSON.stringify(deployed.findResources('AWS::IAM::Policy'))
  expect(text).toContain('ec2:StartInstances')
  expect(text).toContain('ec2:StopInstances')
  expect(text).toContain('instance/')
  expect(text).toContain('dynamodb:LeadingKeys')
  expect(text).not.toContain('s3:PutObject')
  expect(text).not.toContain('dynamodb:Scan')
  expect(JSON.stringify(host.template)).not.toContain('ssm:GetParametersByPath')
})

test('unrelated builds produce the same digest with only the installer and compiled worker', () => {
  const a = workerPackage()
  const b = workerPackage()
  const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')
  expect(hash(a)).toBe(hash(b))
  const release = JSON.parse(gunzipSync(a).toString())
  expect(Object.keys(release).sort()).toEqual(['bootstrap', 'installer', 'worker'])
  expect(release.bootstrap).toBe(readFileSync('scripts/adSkipping/cloud/bootstrap.sh', 'utf8'))
  expect(release.installer).toBe(readFileSync('scripts/adSkipping/cloud/install.py', 'utf8'))
  expect(release.worker).toContain('gpt-6.3-astra')
  expect(release.worker).not.toContain(process.cwd())
})

test('no deployment settings is inert and malformed or wildcard settings fail before deploy', () => {
  expect(workerSettings({})).toBeUndefined()
  const parse = (value: object) => workerSettings({ TINCAN_FAVORITE_HOST: JSON.stringify(value) })
  expect(parse(settings)).toEqual(settings)
  expect(() => parse({ ...settings, Index: '*' })).toThrow()
  expect(() => parse({ ...settings, Bucket: '' })).toThrow()
})
