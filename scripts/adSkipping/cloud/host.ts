import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts'
import { adSkippingEligible } from '../../../amplify/data/adSkipping.ts'
import { FavoriteQueue } from '../../../amplify/favoriteJobs/queue.ts'
import { drain } from './controller.ts'
import type { Config, Result, Work } from './episode.ts'

const home = '/home/tincan'

async function run(work: Work, signal: AbortSignal) {
  const { config, job } = work
  const env: NodeJS.ProcessEnv = {
    PATH: '/opt/tincan:/usr/bin:/bin', HOME: home, CODEX_HOME: home + '/.codex',
    AWS_REGION: config.region, AWS_EC2_METADATA_DISABLED: 'true', AWS_CONFIG_FILE: '/dev/null',
    AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true', AD_SKIPPING_GATE_TABLE: config.gate,
  }
  if (job) {
    const { Credentials } = await new STSClient({}).send(new AssumeRoleCommand({
      RoleArn: config.publisher, RoleSessionName: 'tincan-episode', DurationSeconds: 3000,
      Tags: [{ Key: 'Podcast', Value: job.show }, { Key: 'Episode', Value: job.episode }],
    }), { abortSignal: signal })
    if (!Credentials?.AccessKeyId || !Credentials.SecretAccessKey || !Credentials.SessionToken) throw new Error('No session')
    env.AWS_ACCESS_KEY_ID = Credentials.AccessKeyId
    env.AWS_SECRET_ACCESS_KEY = Credentials.SecretAccessKey
    env.AWS_SESSION_TOKEN = Credentials.SessionToken
  }
  // Keep the machine role, SSM access and all unrelated environment variables
  // out of the media process. appServer.ts further strips the AWS session.
  return new Promise<Result>((resolve, reject) => {
    const fail = () => reject(new Error('Worker process failed'))
    const child = execFile('/usr/bin/setpriv', [
      '--reuid=tincan', '--regid=tincan', '--clear-groups', '--no-new-privs',
      process.execPath, process.argv[1], '--episode',
    ], { env, cwd: home, signal, maxBuffer: 16_384, timeout: job ? 33 * 60_000 : 150_000 }, (error, stdout) => {
      if (error) return fail()
      try {
        const result: Result = JSON.parse(stdout)
        if (!['verified', 'published', 'existing', 'excluded', 'exhausted', 'pause', 'login', 'retry'].includes(result.state)) return fail()
        resolve(result)
      } catch { fail() }
    })
    child.stdin?.on('error', fail)
    child.stdin?.end(JSON.stringify(work))
  })
}

export async function host(config: Config) {
  process.env.AD_SKIPPING_GATE_TABLE = config.gate
  const queue = new FavoriteQueue(new DynamoDBClient({}), config.jobs, config.owner)
  // A signed-out host would otherwise shut down before the operator could
  // open SSM. Only an operator can select this mode and start it manually.
  if ((await queue.control())?.mode === 'maintenance') {
    const end = Date.now() + 20 * 60_000
    while (Date.now() < end && (await queue.control())?.mode === 'maintenance') await delay(15_000)
    return
  }
  await drain(queue, config, run, () => adSkippingEligible(config.owner))
}
