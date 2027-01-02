import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { build } from 'vite'

// Swiping from the left edge to go back in WebKit, over the same fixture as `layout.spec.ts`.
const origin = 'https://phone.test'
const files = new Map<string, { contentType: string; body: string }>()
test.beforeAll(async () => {
  const result = await build({
    logLevel: 'error',
    resolve: { alias: { '/src/main.tsx': resolve('src/test/phone.tsx') } },
    build: { write: false },
  })
  if (!('output' in result)) throw new Error('Expected a single client build')
  for (const asset of result.output) {
    const url = origin + '/' + asset.fileName
    if (asset.type === 'chunk') files.set(url, { contentType: 'text/javascript', body: asset.code })
    else if (url.endsWith('.css')) files.set(url, { contentType: 'text/css', body: String(asset.source) })
    else if (url.endsWith('.html')) files.set(url, { contentType: 'text/html', body: String(asset.source) })
  }
})

/** One finger on whatever is at the left edge, halfway down. */
async function touch(page: Page, type: 'touchstart' | 'touchmove' | 'touchend', across = 0) {
  await page.evaluate(([type, across]) => {
    const y = innerHeight / 2
    const held = window as Window & { held?: Element | null }
    if (type === 'touchstart') held.held = document.elementFromPoint(8, y)
    const finger = { identifier: 1, clientX: 8 + across, clientY: y }
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { touches: type === 'touchend' ? [] : [finger], changedTouches: [finger] })
    held.held!.dispatchEvent(event)
  }, [type, across] as const)
}

const left = (page: Page) => page.getByRole('main').evaluate(main => main.getBoundingClientRect().left)

async function openEpisode(page: Page) {
  await page.route('**/*', route => {
    const asset = files.get(route.request().url())
    return asset ? route.fulfill(asset) : route.abort()
  })
  await page.goto(origin + '/index.html')
  await expect(page.locator('#splash')).toHaveCount(0)
  await page.getByRole('button', { name: 'Episode 18', exact: true }).tap()
  await expect(page.getByRole('heading', { level: 1, name: 'Episode 18' })).toBeVisible()
  await expect.poll(() => left(page)).toBe(0)
}

test.use({ viewport: { width: 320, height: 568 } })

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('the screen follows a swipe from the edge, settles back, and goes back', async ({ page }) => {
    await openEpisode(page)
    await touch(page, 'touchstart')
    await touch(page, 'touchmove', 50)
    expect(await left(page)).toBeGreaterThan(10)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await touch(page, 'touchend', 50)
    await expect.poll(() => left(page)).toBe(0)
    await expect(page.getByRole('heading', { level: 1, name: 'Episode 18' })).toBeVisible()

    await touch(page, 'touchstart')
    await touch(page, 'touchmove', 150)
    await touch(page, 'touchend', 150)
    await expect(page.getByRole('heading', { level: 1, name: 'Latest' })).toBeVisible()
    await expect.poll(() => left(page)).toBe(0)
    expect(await page.pageErrors()).toEqual([])
  })
})

test('with reduced motion the swipe goes back without moving the screen', async ({ page }) => {
  await openEpisode(page)
  await touch(page, 'touchstart')
  await touch(page, 'touchmove', 150)
  expect(await left(page)).toBe(0)
  await touch(page, 'touchend', 150)
  await expect(page.getByRole('heading', { level: 1, name: 'Latest' })).toBeVisible()
})
