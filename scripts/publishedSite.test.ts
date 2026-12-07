import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { frontendPhase, runFrontendPhase } from './amplifyFrontend.ts'
import { git } from './testGit.ts'

// What Amplify Hosting publishes in place of the web app, which is retired
// (ADR 3). The deploy's commands are run as amplify.yml has them, in a
// repository of their own, after a made-up backend deploy.

const PAGE = readFileSync('site/index.html', 'utf8')

/** amplify_outputs.json as a backend deploy might write it, laid out as it pleases. */
const OUTPUTS = '{"auth":{"user_pool_id":"pool"},\n "data":{"url":"https://made-up.example.com/graphql","model_introspection":{}}}\n'
/** The SHA-256 of OUTPUTS, from `sha256sum`. */
const OUTPUTS_SHA256 = '9a80904695c7176bc248919b2a3f269a4dee352a74a9207f534b522acf7e23c6'

let repo: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'tincan-site-'))
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))


/** A checkout of this commit's site, with a client beside it that must not be published. */
function checkout(): string {
  mkdirSync(join(repo, 'site'))
  copyFileSync('site/index.html', join(repo, 'site/index.html'))
  mkdirSync(join(repo, 'src'))
  writeFileSync(join(repo, 'src/main.tsx'), 'the web app')
  writeFileSync(join(repo, 'index.html'), 'the web app')
  git(repo, 'init', '-q')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'site')
  // Written by the backend deploy, and never committed.
  writeFileSync(join(repo, 'amplify_outputs.json'), OUTPUTS)
  return git(repo, 'rev-parse', 'HEAD')
}

describe('the deploy', () => {
  it('publishes the retirement page, the configuration as the backend deploy wrote it, and the marker, and nothing else', () => {
    const commit = checkout()

    expect(runFrontendPhase(repo)).toEqual({
      'index.html': PAGE,
      'amplify_outputs.json': OUTPUTS,
      'deployed-commit.txt': `${commit} ${OUTPUTS_SHA256}\n`,
    })
  })

  it('builds no client to publish', () => {
    expect(frontendPhase().commands.join('\n')).not.toMatch(/\b(npm|npx|node|vite|tsc)\b/)
  })

  it('still publishes when it cannot say which commit is deployed, with a marker that says so', () => {
    checkout()
    rmSync(join(repo, '.git'), { recursive: true })

    const published = runFrontendPhase(repo, { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() })

    expect(published['index.html']).toBe(PAGE)
    expect(published['amplify_outputs.json']).toBe(OUTPUTS)
    expect(published['deployed-commit.txt']).not.toMatch(/^[0-9a-f]{40} /)
  })

  it('never fails for want of the marker', () => {
    const marker = frontendPhase().commands.find((command) => command.includes('deployed-commit.txt'))!
    checkout()

    // Nowhere to write it.
    expect(() => execFileSync('bash', ['-ec', marker], { cwd: repo, stdio: 'pipe' })).not.toThrow()
  })
})

describe('the retirement page', () => {
  it('says that TinCan is now the iPhone app', () => {
    expect(PAGE).toMatch(/<h1>TinCan is now the iPhone app<\/h1>/)
  })

  it('loads nothing from anywhere else', () => {
    expect(PAGE).not.toMatch(/\b(src|href|srcset|action|poster)=|url\(|@import|import\(|fetch\(|XMLHttpRequest|<(link|iframe|img|object|embed)\b/i)
  })

  // Its clearing is checked by hand in a real browser, not here (.scratch/tincan-iphone-only/spec.md:200).
  it('fails at nothing in a browser where every store is missing, or refuses', async () => {
    const refuse = () => {
      throw new Error('SecurityError')
    }
    const refusing = {
      navigator: { serviceWorker: { getRegistrations: refuse }, storage: { getDirectory: refuse } },
      caches: { keys: refuse },
      get localStorage() {
        return refuse()
      },
      get sessionStorage() {
        return refuse()
      },
      indexedDB: { databases: refuse },
      document: { getElementById: refuse },
    }

    await expect(openPage({ navigator: {} })).resolves.toBeUndefined()
    await expect(openPage(refusing)).resolves.toBeUndefined()
  })
})

/** The page's own script, run as a browser would on opening it, with these as its globals. */
function openPage(browser: object): Promise<void> {
  const script = /<script>([\s\S]*?)<\/script>/.exec(PAGE)![1]
  // Not copied: a store that throws when touched must throw in the page.
  return runInNewContext(script, browser)
}
