import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readBuild } from './buildClient.ts'

// What each client's build leaves on disk, from the real Vite config: the web
// app's is what Amplify Hosting serves, the iPhone app's is what its shell bundles.

/** The web app's request for the deployed page, to see if it is newer (see newVersion.test.ts). */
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

describe('the iPhone app', () => {
  let iphone: Built
  beforeAll(async () => void (iphone = await readBuild('iphone', readClient)), 60_000)

  it('is the same app: its page, scripts, styles and loading screen', () => {
    expect(iphone.page).toContain('id="root"')
    expect(iphone.page).toContain('id="splash"')
    expect(iphone.page).toMatch(/<script type="module"[^>]* src="\/assets\/index-[^"]+\.js">/)
    expect(iphone.files.some((name) => name.endsWith('.css'))).toBe(true)
  })

  it('has no service worker, and registers none', () => {
    expect(iphone.files).not.toContain('sw.js')
    expect(iphone.scripts.includes('serviceWorker')).toBe(false)
  })

  it('has none of what installs the web app to a home screen', () => {
    expect(iphone.files.filter((name) => /manifest|icon/.test(name))).toEqual([])
    expect(iphone.page).not.toMatch(/rel="(manifest|icon|apple-touch-icon)"/)
    expect(iphone.page).not.toMatch(/name="(apple-)?mobile-web-app-/)
  })

  it('never looks for a new version', () => {
    expect(ASKS_FOR_DEPLOYED_PAGE.test(iphone.scripts)).toBe(false)
  })

  it('has none of `npm run dev`: neither its entry nor the stand-in native bridge', () => {
    expect(iphone.modules).toContain('src/main.tsx')
    expect(iphone.modules.filter((id) => id === 'src/lookAtTheScreens.ts' || id.startsWith('src/test/'))).toEqual([])
  })

  it('calls native code', () => {
    expect(iphone.scripts.includes('Capacitor')).toBe(true)
    expect(iphone.scripts.includes('player joined native audio')).toBe(true)
    expect(iphone.scripts.includes('screens restored as they were left')).toBe(true)
  })
})

describe('the web app', () => {
  let web: Built
  beforeAll(async () => void (web = await readBuild('production', readClient)), 60_000)

  it('keeps its service worker, home-screen pieces and watch for a new version', () => {
    expect(web.files).toEqual(
      expect.arrayContaining(['sw.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png']),
    )
    expect(web.page).toContain('rel="manifest"')
    expect(web.page).toContain('rel="apple-touch-icon"')
    expect(web.page).toContain('name="mobile-web-app-capable"')
    expect(web.scripts.includes('/sw.js')).toBe(true)
    expect(ASKS_FOR_DEPLOYED_PAGE.test(web.scripts)).toBe(true)
  })

  it('has nothing that calls native code, or that only the iPhone app logs', () => {
    expect(web.scripts.includes('Capacitor')).toBe(false)
    expect(web.scripts.includes('player joined native audio')).toBe(false)
    expect(web.scripts.includes('latest loaded from the backend')).toBe(false)
    expect(web.scripts.includes('screens restored as they were left')).toBe(false)
  })
})
