import { expect, test, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { build } from 'vite'

// The shared tabs, header buttons and empty screens in WebKit, over the same fixture as `layout.spec.ts`.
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
    else if (url.endsWith('.css')) {
      const body = String(asset.source)
        .replaceAll('env(safe-area-inset-top)', '20px')
        .replaceAll('env(safe-area-inset-bottom)', '0px')
      files.set(url, { contentType: 'text/css', body })
    } else if (url.endsWith('.html')) files.set(url, { contentType: 'text/html', body: String(asset.source) })
  }
})

async function open(page: Page) {
  await page.route('**/*', route => {
    const asset = files.get(route.request().url())
    return asset ? route.fulfill(asset) : route.abort()
  })
  await page.goto(origin + '/index.html')
  await expect(page.getByRole('heading', { name: 'Latest', exact: true })).toBeVisible()
  await expect(page.locator('#splash')).toHaveCount(0)
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

/** Each control is on screen, uncovered, and at least 44 points each way. */
async function reachable(controls: Locator) {
  await expect(controls.first()).toBeVisible()
  await expect.poll(() => controls.evaluateAll(items => items.flatMap(item => {
    const { left, top, right, bottom, width, height } = item.getBoundingClientRect()
    const hit = document.elementFromPoint(left + width / 2, top + height / 2)
    if (width >= 44 && height >= 44 && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight && hit && item.contains(hit)) return []
    return [{ control: item.getAttribute('aria-label') ?? item.textContent, left, top, width, height }]
  }))).toEqual([])
}

test('tabs, header buttons and an empty screen’s button fit the smallest phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await open(page)
  const whole = async (controls: Locator) => {
    await reachable(controls)
    expect(await controls.evaluateAll(items => items.filter(item => item.scrollWidth > item.clientWidth)
      .map(item => item.getAttribute('aria-label') ?? item.textContent))).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  }
  await button(page, 'Favorites').tap()
  await whole(button(page, 'Show all'))
  await button(page, 'Show all').tap()
  await expect(button(page, 'All')).toHaveAttribute('aria-pressed', 'true')
  // A chip is drawn smaller than the 44 points that take its tap.
  expect(await button(page, 'All').evaluate(chip => {
    const { left, top, width, height } = chip.getBoundingClientRect()
    return [-21, 21].every(y => document.elementFromPoint(left + width / 2, top + height / 2 + y) === chip)
  })).toBe(true)

  await button(page, 'Library').tap()
  const tabs = page.getByRole('tablist', { name: 'Library view' }).getByRole('tab')
  await whole(tabs)
  expect(new Set(await tabs.evaluateAll(items => items.map(item => item.getBoundingClientRect().top))).size).toBe(1)
  await whole(page.locator('.library header button, .top-bars button'))

  await button(page, 'News and interviews, 18 podcasts').tap()
  await button(page, /^Show 2\b/).tap()
  await whole(page.getByRole('tablist', { name: 'Episodes shown' }).getByRole('tab'))
  await whole(page.locator('main > nav button'))

  // A long name ends in an ellipsis and leaves the other buttons whole.
  const back = button(page, /^Back to/)
  await back.locator('span').evaluate(el => { el.textContent = 'The Extraordinarily Long-Winded Chronicle of Everything' })
  await reachable(page.locator('main > nav button'))
  expect(await back.locator('span').evaluate(el => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)).toBe(true)
})
