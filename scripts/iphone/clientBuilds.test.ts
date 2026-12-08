import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readBuild } from './buildClient.ts'

// What the client's one build leaves on disk, from the real Vite config: it
// is what the iPhone app's shell bundles. The web app is retired (ADR 3).

/** Where `main.tsx` finds the configuration as it is built. */
const OUTPUTS = 'amplify_outputs.json'
/** Built with when there is none here, as in CI. */
const MADE_UP_OUTPUTS = { version: '1.4', auth: { user_pool_id: 'us-east-1_madeup', aws_region: 'us-east-1' }, data: { url: 'https://made-up.example.com/graphql' } }

/** How the web app once asked for the deployed page, to see if it was newer. */
const ASKS_FOR_DEPLOYED_PAGE = /fetch\([`"']\/[`"'],\{cache:[`"']no-store[`"']\}\)/

interface Built {
  files: string[]
  page: string
  /** Everything the page can run, as one text. Too long to print: assert on `includes`, not `toContain`. */
  scripts: string
  /** The source files the scripts were made from, from the repo's root. */
  modules: string[]
}

function readClient(outDir: string, modules: string[]): Built {
  const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(outDir.length + 1))
  const read = (name: string) => readFileSync(join(outDir, name), 'utf8')
  return {
    files,
    page: read('index.html'),
    scripts: files.filter((name) => name.endsWith('.js')).map(read).join('\n'),
    modules: modules.map((id) => relative(process.cwd(), id).split(sep).join('/')),
  }
}

// Vitest sets NODE_ENV to "test", which would build the app in development mode.
const nodeEnv = process.env.NODE_ENV
beforeAll(() => void (process.env.NODE_ENV = 'production'))
afterAll(() => void (process.env.NODE_ENV = nodeEnv))

describe('the client', () => {
  let client: Built
  let configuration: { auth: { user_pool_id: string }; data: { url: string } }
  beforeAll(async () => {
    const madeUp = !existsSync(OUTPUTS)
    if (madeUp) writeFileSync(OUTPUTS, JSON.stringify(MADE_UP_OUTPUTS), { flag: 'wx' })
    try {
      configuration = JSON.parse(readFileSync(OUTPUTS, 'utf8'))
      client = await readBuild(readClient)
    } finally {
      if (madeUp) rmSync(OUTPUTS)
    }
  }, 60_000)

  it('is the same app: its page, scripts, styles and loading screen', () => {
    expect(client.page).toContain('id="root"')
    expect(client.page).toContain('id="splash"')
    expect(client.page).toMatch(/<script type="module"[^>]* src="\/assets\/index-[^"]+\.js">/)
    expect(client.files.some((name) => name.endsWith('.css'))).toBe(true)
  })

  it('has no service worker, and registers none', () => {
    expect(client.files).not.toContain('sw.js')
    expect(client.scripts.includes('serviceWorker')).toBe(false)
  })

  it('has none of what installs the web app to a home screen', () => {
    expect(client.files.filter((name) => /manifest|icon/.test(name))).toEqual([])
    expect(client.page).not.toMatch(/rel="(manifest|icon|apple-touch-icon)"/)
    expect(client.page).not.toMatch(/name="(apple-)?mobile-web-app-/)
  })

  it('never looks for a new version', () => {
    expect(ASKS_FOR_DEPLOYED_PAGE.test(client.scripts)).toBe(false)
  })

  it('has none of `npm run dev`: neither its entry nor the stand-in native bridge', () => {
    expect(client.modules).toContain('src/main.tsx')
    expect(client.modules.filter((id) => id === 'src/lookAtTheScreens.ts' || id.startsWith('src/test/'))).toEqual([])
  })

  it('has none of the simulator’s own entry', () => {
    expect(client.modules.filter((id) => id.startsWith('src/simulator/'))).toEqual([])
  })

  it('has none of the stand-in backend that the simulator’s build runs on: neither its data service nor its Cognito', () => {
    for (const standIn of ['src/test/standInBackend.ts', 'src/test/fakes.ts', 'src/test/fakeCognito.ts']) {
      expect(client.modules, standIn).not.toContain(standIn)
    }
    expect(client.scripts.includes('There is no library named'), 'the stand-in libraries').toBe(false)
  })

  it('is built with the configuration', () => {
    expect(client.scripts.includes(configuration.auth.user_pool_id)).toBe(true)
    expect(client.scripts.includes(configuration.data.url)).toBe(true)
  })

  it('has none of the web app’s player or downloads: no browser media controls, audio session, file storage or screen hold', () => {
    expect(client.files.filter((name) => /worker/i.test(name))).toEqual([])
    for (const browserOnly of ['mediaSession', 'audioSession', 'getDirectory', 'createSyncAccessHandle', 'wakeLock']) {
      expect(client.scripts.includes(browserOnly), browserOnly).toBe(false)
    }
  })

  it('calls native code', () => {
    expect(client.scripts.includes('Capacitor')).toBe(true)
    expect(client.scripts.includes('player joined native audio')).toBe(true)
    expect(client.scripts.includes('screens restored as they were left')).toBe(true)
  })
})

// The simulator's build: the app that the UI tests run in a simulator, on every pull request (docs/iphone/simulator.md).
describe('the simulator’s build', () => {
  let simulator: Built
  beforeAll(async () => {
    simulator = await readBuild(readClient, { mode: 'simulator' })
  }, 60_000)

  it('opens on its own entry, and not the app’s', () => {
    expect(simulator.modules).toContain('src/simulator/main.tsx')
    expect(simulator.modules).not.toContain('src/main.tsx')
    expect(simulator.page).toMatch(/<script type="module"[^>]* src="\/assets\/index-[^"]+\.js">/)
  })

  it('puts the services together over the real native bridge and a stand-in backend', () => {
    expect(simulator.modules).toContain('src/iphoneAssembly.ts')
    expect(simulator.modules).toContain('src/native/capacitorBridge.ts')
    expect(simulator.modules).toContain('src/test/standInBackend.ts')
    expect(simulator.modules).toContain('src/test/fakeCognito.ts')
    expect(simulator.modules).not.toContain('src/lookAtTheScreens.ts')
  })

  it('starts as the launch settings say, which native code hands it before it loads', () => {
    expect(simulator.modules).toContain('src/simulator/launchSettings.ts')
  })
})
