import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { CfnInclude } from 'aws-cdk-lib/cloudformation-include'
import { Stack } from 'aws-cdk-lib'
import { CfnInstance } from 'aws-cdk-lib/aws-ec2'
import { CfnPolicy } from 'aws-cdk-lib/aws-iam'
import { Asset } from 'aws-cdk-lib/aws-s3-assets'
import { StringParameter } from 'aws-cdk-lib/aws-ssm'
import { buildSync } from 'esbuild'
import { isListenerId } from '../data/listener'

const directory = 'scripts/adSkipping/cloud'
const setting = '/tincan/favorites/release'
const stackName = 'TinCan-FavoriteAudio'
const parameters = ['Image', 'Vpc', 'Subnet', 'Episodes', 'Podcasts', 'Gate', 'Recordings', 'Bucket', 'Index'] as const
export type HostSettings = Record<typeof parameters[number], string>

export function workerSettings(env: NodeJS.ProcessEnv) {
  if (!env.TINCAN_FAVORITE_HOST) return
  const settings: HostSettings = JSON.parse(env.TINCAN_FAVORITE_HOST)
  if (!settings || parameters.some(k => typeof settings[k] !== 'string' || !/^[\w.-]{3,255}$/.test(settings[k]))) {
    throw new Error('Incomplete favorite worker settings')
  }
  return settings
}

export function workerPackage() {
  const result = buildSync({
    entryPoints: [join(directory, 'main.ts')], platform: 'node', format: 'cjs', bundle: true,
    write: false, minify: true, target: 'node24', legalComments: 'inline',
  })
  // Hash the actual bundled code and pinned runtime installer. Unrelated
  // commits and volatile build paths must not produce new releases.
  return gzipSync(JSON.stringify({
    bootstrap: readFileSync(join(directory, 'bootstrap.sh'), 'utf8'),
    installer: readFileSync(join(directory, 'install.py'), 'utf8'),
    worker: result.outputFiles[0].text,
  }))
}

function asset(stack: Stack) {
  const data = workerPackage()
  const dir = mkdtempSync(join(tmpdir(), 'tincan-worker-'))
  try {
    const path = join(dir, 'worker.gz')
    writeFileSync(path, data)
    return { file: new Asset(stack, 'WorkerCode', { path }), sha256: createHash('sha256').update(data).digest('hex') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Amplify synthesizes and deploys every stack in the same CDK app. Preserve
// the original host stack name and logical IDs, including the encrypted disk.
export function favoriteHost(backend: Stack, owner: string, settings: HostSettings) {
  if (!isListenerId(owner)) throw new Error('Invalid worker owner')
  const stack = new Stack(backend.node.root, 'FavoriteAudio', {
    stackName, terminationProtection: true, tags: { Project: 'TinCan', Component: 'FavoriteAudio' },
  })
  const template = new CfnInclude(stack, 'HostTemplate', {
    templateFile: join(directory, 'host.yaml'), preserveLogicalIds: true,
    // Resolve the private deployment value here. A masked NoEcho parameter
    // cannot compare equal on a subsequent unchanged CDK deployment.
    parameters: { Listener: owner },
  })
  for (const key of parameters) {
    if (key !== 'Index') template.getParameter(key).default = settings[key]
  }
  const instance = template.getResource('Worker') as CfnInstance
  const jobs = template.getResource('Jobs')
  const publisher = template.getResource('Publisher')
  const host = template.getResource('Host')
  const { file, sha256 } = asset(stack)
  const release = new StringParameter(stack, 'FavoriteRelease', {
    parameterName: setting,
    stringValue: stack.toJsonString({
      sha256, bucket: file.s3BucketName, key: file.s3ObjectKey,
      config: {
        owner, region: stack.region, instance: instance.ref, jobs: jobs.ref, publisher: publisher.getAtt('Arn').toString(),
        podcasts: settings.Podcasts, episodes: settings.Episodes, gate: settings.Gate,
        recordings: settings.Recordings, bucket: settings.Bucket,
      },
    }),
  })
  new CfnPolicy(stack, 'ReadRelease', {
    roles: [host.ref], policyName: 'ReadVerifiedWorker',
    policyDocument: { Version: '2012-10-17', Statement: [
      { Effect: 'Allow', Action: 'ssm:GetParameter', Resource: release.parameterArn },
      { Effect: 'Allow', Action: 's3:GetObject', Resource: file.bucket.arnForObjects(file.s3ObjectKey) },
    ] },
  })
  // The loader is needed once on a new disk. Worker releases are separate
  // CDK assets, so publishing a release never rewrites EC2 user data.
  const original = stack.resolve(instance.userData) as { 'Fn::Base64': string }
  const bootstrap = readFileSync(join(directory, 'bootstrap.sh'), 'utf8')
  instance.addPropertyOverride('UserData', { 'Fn::Base64': original['Fn::Base64'] + '\n' + bootstrap })
  return { instance: instance.ref, table: jobs.ref, index: settings.Index }
}
