import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { frontendPhase, publish } from './amplifyFrontend.ts'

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

function git(...args: string[]): string {
  const settings = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false']
  return execFileSync('git', [...settings, ...args], { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
}

/** A checkout of this commit's site, with a client beside it that must not be published. */
function checkout(): string {
  mkdirSync(join(repo, 'site'))
  copyFileSync('site/index.html', join(repo, 'site/index.html'))
  mkdirSync(join(repo, 'src'))
  writeFileSync(join(repo, 'src/main.tsx'), 'the web app')
  writeFileSync(join(repo, 'index.html'), 'the web app')
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'site')
  // Written by the backend deploy, and never committed.
  writeFileSync(join(repo, 'amplify_outputs.json'), OUTPUTS)
  return git('rev-parse', 'HEAD')
}

describe('the deploy', () => {
  it('publishes the retirement page, the configuration as the backend deploy wrote it, and the marker, and nothing else', () => {
    const commit = checkout()

    expect(publish(repo)).toEqual({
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

    const published = publish(repo, { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() })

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

/** The page's own script, run as a browser would on opening it, over this browser's stores. */
function openPage(browser: Record<string, unknown>): Promise<void> {
  const script = /<script>([\s\S]*?)<\/script>/.exec(PAGE)![1]
  const status = { textContent: '' }
  // Not spread: a store that throws when touched must throw in the page.
  return runInNewContext(script, Object.assign(browser, { document: { getElementById: () => status } }))
}

/** Stores holding what the web app left, each as a browser keeps it. */
function webAppLeftovers() {
  const registrations = new Set(['/'])
  const cacheNames = new Set(['tincan-shell-0123456789abcdef'])
  const files = new Set(['episode-1.mp3', 'episode-2.mp3', 'episode-1.mp3.part'])
  const databases = new Set(['amplify-datastore', 'tincan'])
  const records = (entries: Record<string, string>) => {
    const map = new Map(Object.entries(entries))
    return {
      map,
      store: { clear: () => map.clear(), getItem: (key: string) => map.get(key) ?? null, get length() { return map.size } },
    }
  }
  const local = records({
    'tincan.device.podcasts': '[]',
    'tincan.playbackLog': 'lines',
    'CognitoIdentityServiceProvider.client.user.accessToken': 'a token',
  })
  const session = records({ 'tincan.session': 'x' })
  const browser = {
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [...registrations].map((scope) => ({ unregister: async () => registrations.delete(scope) })),
      },
      storage: {
        getDirectory: async () => ({
          keys: async function* () {
            yield* [...files]
          },
          removeEntry: async (name: string) => void files.delete(name),
        }),
      },
    },
    caches: { keys: async () => [...cacheNames], delete: async (name: string) => cacheNames.delete(name) },
    localStorage: local.store,
    sessionStorage: session.store,
    indexedDB: {
      databases: async () => [...databases].map((name) => ({ name })),
      deleteDatabase: (name: string) => void databases.delete(name),
    },
  }
  const left = () => ({
    registrations: [...registrations],
    caches: [...cacheNames],
    files: [...files],
    localStorage: [...local.map.keys()],
    sessionStorage: [...session.map.keys()],
    databases: [...databases],
  })
  return { browser, left }
}

const NOTHING_LEFT = { registrations: [], caches: [], files: [], localStorage: [], sessionStorage: [], databases: [] }

describe('the retirement page', () => {
  it('says that TinCan is now the iPhone app', () => {
    expect(PAGE).toMatch(/<h1>TinCan is now the iPhone app<\/h1>/)
  })

  it('loads nothing from anywhere else', () => {
    expect(PAGE).not.toMatch(/\b(src|href|srcset|action|poster)=|url\(|@import|import\(|fetch\(|XMLHttpRequest|<(link|iframe|img|object|embed)\b/i)
  })

  it('clears what the web app left: its service worker, stored shell, downloads and local records, sign-in included', async () => {
    const { browser, left } = webAppLeftovers()

    await openPage(browser)

    expect(left()).toEqual(NOTHING_LEFT)
  })

  it('clears what it can when a store refuses, and fails at nothing', async () => {
    const { browser, left } = webAppLeftovers()
    browser.navigator.serviceWorker.getRegistrations = () => Promise.reject(new Error('refused'))
    Object.defineProperty(browser, 'sessionStorage', {
      get() {
        throw new Error('SecurityError')
      },
    })

    await openPage(browser)

    expect(left()).toEqual({ ...NOTHING_LEFT, registrations: ['/'], sessionStorage: ['tincan.session'] })
  })

  it('fails at nothing in a browser that has none of those stores', async () => {
    await expect(openPage({ navigator: {} })).resolves.toBeUndefined()
  })
})
