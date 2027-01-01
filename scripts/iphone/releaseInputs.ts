import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { changedInputs } from './needsRelease.ts'

type Get = (path: string) => unknown

interface Upload {
  id: number
  sha: string
  web?: number
  key: string
}

interface Run {
  id: number
  run_attempt: number
  head_sha: string
  head_branch: string
  status: string
  conclusion: string | null
}

const providers = ['Xcode Cloud archive and TestFlight', 'Sign and upload']

// A downstream retry can finish days after the upload. Use the signing job's clock.
export function renewalDue(get: Get, now: number) {
  const { workflow_runs } = get('workflows/iphone-release.yml/runs?branch=main&status=success&per_page=100') as {
    workflow_runs: Run[]
  }
  for (const run of workflow_runs) {
    if (run.head_branch !== 'main' || run.conclusion !== 'success' || !Number.isSafeInteger(run.id))
      throw new Error('Unexpected release history')
    const { jobs } = get('runs/' + run.id + '/jobs?filter=all&per_page=100') as {
      jobs: { name: string; conclusion: string; completed_at: string }[]
    }
    if (jobs.length >= 100 || !jobs.some(job => providers.includes(job.name)))
      throw new Error('Incomplete release job history')
    const uploads = jobs.filter(job => providers.includes(job.name) && job.conclusion === 'success')
    if (!uploads.length) continue
    const latest = Math.max(...uploads.map(job => Date.parse(job.completed_at)))
    if (!Number.isFinite(latest) || latest > now) throw new Error('Unexpected upload time')
    return now - latest >= 45 * 86_400_000
  }
  if (workflow_runs.length >= 100) throw new Error('Incomplete release history')
  return true
}

// A newer commit might have skipped Actions entirely. Defer only to a real push check,
// including one queued between this check and a later notes-only merge.
export function newerCheck(get: Get, current: number) {
  const { workflow_runs } = get('workflows/iphone-push.yml/runs?branch=main&event=push&per_page=100') as {
    workflow_runs: { run_number: number; conclusion: string | null; head_commit: { message: string } | null }[]
  }
  return workflow_runs.some(run =>
    run.run_number > current && (run.conclusion === null || run.conclusion === 'success')
  )
}

/** Look past checks that never reached signing. An upload can precede a failure or cancellation. */
export function lastUpload(get: Get): Upload | undefined {
  const { workflow_runs } = get('workflows/iphone-release.yml/runs?branch=main&per_page=10') as { workflow_runs: Run[] }
  for (const run of workflow_runs) {
    if (run.head_branch !== 'main' || !Number.isSafeInteger(run.id) || run.id <= 0 || !/^[0-9a-f]{40}$/.test(run.head_sha))
      return undefined

    if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt <= 0) return undefined

    // A retry of a downstream job can reuse an upload from an earlier attempt.
    const { jobs } = get('runs/' + run.id + '/jobs?filter=all&per_page=100') as {
      jobs: { name: string; conclusion: string | null }[]
    }
    // Only explicit provider skips can rule out an upload. A missing or truncated job list cannot.
    if (jobs.length >= 100 || !jobs.some(job => providers.includes(job.name))) return undefined
    const signed = jobs.filter(job => providers.includes(job.name) && job.conclusion !== 'skipped')
    if (!signed.length && run.status === 'completed') continue
    // Don't skip a revert against an older green run if testers could already have a newer build.
    if (run.status !== 'completed' || run.conclusion !== 'success' || !signed.some(job => job.conclusion === 'success'))
      return undefined

    const { artifacts } = get('runs/' + run.id + '/artifacts?name=iphone-web') as {
      artifacts: { id: number; name: string; expired: boolean }[]
    }
    const web = artifacts.filter(a => a.name === 'iphone-web' && a.expired === false && Number.isSafeInteger(a.id) && a.id > 0)
      .sort((a, b) => b.id - a.id)[0]?.id
    return { id: run.id, sha: run.head_sha, web, key: `iphone-web-${run.id}-${run.run_attempt}` }
  }
  return undefined
}

/** Compare the whole gap since the last upload, including any failed or superseded pushes. */
export function plan(repo: string, base: string | undefined): 'release' | 'compare' | 'skip' {
  if (!base || !/^[0-9a-f]{40}$/.test(base)) return 'release'
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' })
  try {
    git('merge-base', '--is-ancestor', base, 'HEAD')
    const files = changedInputs(repo, base, git('rev-parse', 'HEAD').trim())
    if (!files) return 'release'
    if (!files.length) return 'skip'
    for (const file of files) {
      if (file.startsWith('ios/')) return 'release'
      if (file === 'scripts/iphone/release.sh') return 'release'
      if (file === '.github/workflows/iphone-release.yml') {
        // Trigger edits do not change what gets signed. Changes to the Mac jobs might.
        const macJobs = (ref: string) => git('show', ref + ':' + file).match(/^  route:\n.*/ms)?.[0]
        const old = macJobs(base)
        if (!old || old !== macJobs('HEAD')) return 'release'
      }
    }
  } catch {
    // Missing history is never proof that the installed app is current.
    return 'release'
  }
  return 'compare'
}

/** Compare exactly the three paths handed to Xcode. ZIP timestamps and unrelated project files do not count. */
export function sameBundle(previous: string, current: string) {
  return ['public', 'config.xml', 'capacitor.config.json'].every(
    name => spawnSync('diff', ['-qr', join(previous, name), join(current, name)]).status === 0,
  )
}

function api(path: string): unknown {
  return JSON.parse(execFileSync('gh', ['api', 'repos/' + process.env.GITHUB_REPOSITORY + '/actions/' + path], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }))
}

export function newerPushWaiting() {
  return newerCheck(api, Number(process.env.GITHUB_RUN_NUMBER))
}

if (import.meta.main) {
  if (process.argv[2] === 'renewal') {
    console.log('decision=' + (renewalDue(api, Date.now()) ? 'release' : 'skip'))
  } else if (process.argv[2] === 'compare') {
    const equal = sameBundle(join(process.env.RUNNER_TEMP!, 'previous-iphone'), 'ios/App/App')
    console.log('decision=' + (equal ? 'skip' : 'release'))
  } else if (newerPushWaiting()) {
    console.log('decision=defer')
  } else if (process.argv[2] === 'confirm') {
    console.log('decision=release')
  } else {
    const previous = lastUpload(api)
    console.log('decision=' + plan('.', previous?.sha))
    if (previous) {
      console.log('run=' + previous.id)
      console.log('sha=' + previous.sha)
      console.log('key=' + previous.key)
      if (previous.web) console.log('artifact=' + previous.web)
    }
  }
}
