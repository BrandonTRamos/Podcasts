import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'

// What each client's build leaves on disk, from the real Vite config: the web
// app's is what Amplify Hosting serves, the iPhone app's is what its shell bundles.

/** The web app's request for the deployed page, to see if it is newer (see newVersion.test.ts). */
const ASKS_FOR_DEPLOYED_PAGE = /fetch\([`"']\/[`"'],\{cache:[`"']no-store[`"']\}\)/

interface Built {
  files: string[]
  page: string
  /** Everything the page can run, as one text. Too long to print: assert on `includes`, not `toContain`. */
  scripts: string
}

async function buildClient(mode: string): Promise<Built> {
  const outDir = mkdtempSync(join(tmpdir(), 'tincan-build-'))
  built.push(outDir)
  await build({ mode, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(outDir.length + 1))
  const read = (name: string) => readFileSync(join(outDir, name), 'utf8')
  return { files, page: read('index.html'), scripts: files.filter((name) => name.endsWith('.js')).map(read).join('\n') }
}

const built: string[] = []
afterAll(() => built.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

// Vitest sets NODE_ENV to "test", which would build the app in development mode.
const nodeEnv = process.env.NODE_ENV
beforeAll(() => void (process.env.NODE_ENV = 'production'))
afterAll(() => void (process.env.NODE_ENV = nodeEnv))

describe('the iPhone app', () => {
  let iphone: Built
  beforeAll(async () => void (iphone = await buildClient('iphone')), 60_000)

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

  // Ticket 02's test screen: to remove it, see src/audioSpike/.
  it('has the audio test screen', () => {
    expect(iphone.scripts.includes('audio-test')).toBe(true)
  })
})

describe('the web app', () => {
  let web: Built
  beforeAll(async () => void (web = await buildClient('production')), 60_000)

  it('keeps its service worker, home-screen pieces and watch for a new version', () => {
    expect(web.files).toEqual(
      expect.arrayContaining(['sw.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png']),
    )
    expect(web.page).toContain('rel="manifest"')
    expect(web.page).toContain('rel="apple-touch-icon"')
    expect(web.page).toContain('name="apple-mobile-web-app-capable"')
    expect(web.scripts.includes('/sw.js')).toBe(true)
    expect(ASKS_FOR_DEPLOYED_PAGE.test(web.scripts)).toBe(true)
  })

  it('has no audio test screen, and nothing that calls native code', () => {
    expect(web.scripts.includes('audio-test')).toBe(false)
    expect(web.scripts.includes('Capacitor')).toBe(false)
  })
})
