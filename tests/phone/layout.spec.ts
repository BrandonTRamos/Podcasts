import { expect, test, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { build } from 'vite'
import type { OutputPlacement } from '../../src/native/audioOutput'

// Bundle the real index, CSS and App. Only the entry that supplies services
// changes. Fulfil requests from memory so a test can never contact a live API.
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
      // Headless WebKit has no notch or home indicator. Supply device insets
      // at the env() calls, leaving the app's own layout rules in control.
      const body = String(asset.source)
        .replaceAll('env(safe-area-inset-top)', '47px')
        .replaceAll('env(safe-area-inset-bottom)', '34px')
      files.set(url, { contentType: 'text/css', body })
    } else if (url.endsWith('.html')) files.set(url, { contentType: 'text/html', body: String(asset.source) })
  }
  files.set('https://shows.test/cover.svg', {
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#ed007e"/></svg>',
  })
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

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([])
})

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

const outputPlacement = (page: Page) => page.evaluate(() => Reflect.get(window, 'outputPlacement') as OutputPlacement)

/** The native picker occupies the trailing square. Check the actual placement sent across the bridge. */
async function expectOutputBesideClose(page: Page) {
  const close = button(page, 'Close now playing')
  await expect.poll(async () => {
    const placement = await outputPlacement(page)
    const bounds = await close.boundingBox()
    if (!placement.visible || !bounds) return false
    const { x, y, width, height } = placement
    const screenWidth = page.viewportSize()!.width
    const nameCenter = x + (width - height) / 2
    return x >= bounds.x + bounds.width && x + width <= screenWidth && Math.abs(nameCenter - screenWidth / 2) < 2 &&
      height >= 44 && width > height && Math.abs(y - bounds.y) < 1 && y >= 47
  }).toBe(true)
}

// A Playwright click can scroll the target into view. Check its bounds and
// hit-test its center before interacting, including fixed bars and overlays.
async function reachable(controls: Locator) {
  await expect(controls.first()).toBeVisible()
  await expect.poll(() => controls.evaluateAll(items => items.flatMap(item => {
    const { left, top, right, bottom, width, height } = item.getBoundingClientRect()
    const hit = document.elementFromPoint(left + width / 2, top + height / 2)
    if (width > 0 && height > 0 && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight && hit && item.contains(hit)) return []
    return [{ control: item.getAttribute('aria-label') ?? item.textContent, left, top, right, bottom, hit: hit?.tagName }]
  }))).toEqual([])
}

async function checkEpisodeLayout(row: Locator, clearBottom: number) {
  const geometry = await row.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
    const title = el.querySelector('h2 button')!
    const text = title.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(title)
    const lines = Array.from(range.getClientRects())
    const date = rect('.episode-meta')
    const duration = rect('.episode-line')
    const add = rect('.add-button')
    const play = rect('.play-ring')
    const center = (r: DOMRect) => r.top + r.height / 2
    return {
      top: bounds.top, bottom: bounds.bottom,
      gap: (el.nextElementSibling?.getBoundingClientRect().top ?? bounds.bottom) - bounds.bottom,
      lines: lines.length,
      fits: lines.length > 0 && lines.every(line => line.left >= text.left - 1 && line.right <= text.right + 1 &&
        line.top >= text.top - 1 && line.bottom <= text.bottom + 1) &&
        bounds.left <= text.left && text.right <= add.left && add.right <= play.left && play.right <= bounds.right &&
        bounds.top <= date.top && date.bottom <= text.top && text.bottom <= duration.top && duration.bottom <= bounds.bottom,
      aligned: [add, play].every(r => r.width >= 44 && r.height >= 44 && Math.abs(center(r) - center(bounds)) < 1),
    }
  })
  expect(geometry, await row.getByRole('heading').innerText()).toMatchObject({ gap: 0, fits: true, aligned: true })
  expect(geometry.top).toBeGreaterThanOrEqual(47)
  expect(geometry.bottom).toBeLessThanOrEqual(clearBottom)
  await reachable(row.locator('h2 button, .add-button, .play-ring'))
  return geometry.lines
}

// A filtered row can still have correct bounds and hit targets while WebKit
// paints it blank. Leave its foot under the tabs and sample the exposed title.
async function checkCrossingTitle(page: Page, row: Locator, clearBottom: number) {
  const tabs = page.getByRole('navigation', { name: 'Sections' })
  const edge = await tabs.evaluate(el => el.getBoundingClientRect().top)
  await row.evaluate(async (el, y) => {
    window.scrollBy(0, el.getBoundingClientRect().bottom - y - 6)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, edge)
  const box = (await row.boundingBox())!
  expect(box.y).toBeLessThan(edge)
  expect(box.y + box.height).toBeGreaterThan(edge)
  expect(await row.evaluate(el => !!el.closest('[data-glass-rim]'))).toBe(false)
  const title = (await row.getByRole('heading').boundingBox())!
  expect(title.y + 20).toBeLessThan(clearBottom)
  const pixels = await page.screenshot({
    clip: { x: Math.ceil(title.x), y: Math.ceil(title.y), width: Math.floor(title.width), height: 20 },
  })
  const ink = await page.evaluate(async png => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + png
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, image.width, image.height)
    return data.filter((value, i) => i % 4 === 0 && value > 160).length
  }, pixels.toString('base64'))
  expect(ink).toBeGreaterThan(30)
}

// Compare the same glass, shadows and background with and without the list.
// Visibility preserves layout and scroll position, including the safe-area gap.
async function titleInk(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const painted = await page.screenshot({ clip })
  const hidden = await page.screenshot({ clip, style: '.episodes { visibility: hidden !important }' })
  return page.evaluate(async pngs => {
    const [shown, blank] = await Promise.all(pngs.map(async png => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + png
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      return context.getImageData(0, 0, image.width, image.height).data
    }))
    // Dark mode titles lighten the background. Ignore small compositing differences.
    let ink = 0
    for (let i = 0; i < shown.length; i += 4) {
      if (shown[i] - blank[i] >= 24 && shown[i + 1] - blank[i + 1] >= 24) ink++
    }
    return ink
  }, [painted.toString('base64'), hidden.toString('base64')])
}

async function finishTransitions(page: Page) {
  await page.evaluate(async () => {
    await Promise.allSettled(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
      .map(a => a.finished))
  })
}

async function checkUnderTabs(page: Page, heading: Locator, playing: boolean) {
  await expect(heading).toBeVisible()
  await finishTransitions(page)
  const mini = page.getByRole('region', { name: 'Mini player' })
  await expect(mini).toHaveCount(playing ? 1 : 0)
  const tabs = page.getByRole('navigation', { name: 'Sections' })
  const bar = (await tabs.boundingBox())!
  const bottom = bar.y + bar.height
  const foot = await page.evaluate(() => innerHeight)
  const icons = (await tabs.locator('.icon').first().boundingBox())!
  // Stay inside the capsule, between its upper rim and the icons. Then put
  // the very same line halfway between the bottom of the tabs and the screen.
  const inside = Math.ceil(bar.y) + 4
  const below = Math.round((bottom + foot) / 2) - 7
  expect(inside + 14).toBeLessThan(icons.y)
  expect(below).toBeGreaterThan(bottom)
  expect(below + 14).toBeLessThan(foot)
  for (const [region, y] of [['behind the tabs', inside], ['below the tabs', below]] as const) {
    await heading.evaluate(async (el, top) => {
      window.scrollBy(0, el.getBoundingClientRect().top - top)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }, y - 3)
    const title = (await heading.boundingBox())!
    expect(Math.abs(title.y - (y - 3))).toBeLessThan(2)
    expect(title.height).toBeGreaterThan(35)
    expect(await heading.evaluate(el => !!el.closest('[data-glass-rim]'))).toBe(false)
    const x = Math.ceil(Math.max(title.x, bar.x + bar.height / 2))
    const right = Math.floor(Math.min(title.x + title.width, bar.x + bar.width - bar.height / 2))
    const ink = await titleInk(page, { x, y, width: right - x, height: 14 })
    expect(ink, (await heading.innerText()) + ' ' + region).toBeGreaterThan(60)
  }

  // Scrolling under the bars is intentional, but an explicit scroll to a row
  // should leave it clear of the controls on every screen.
  const overlay = playing ? mini : tabs
  const rowBottom = await heading.evaluate(el => {
    const row = el.closest('.episode-row')!
    row.scrollIntoView({ block: 'end' })
    return row.getBoundingClientRect().bottom
  })
  expect(rowBottom).toBeLessThanOrEqual((await overlay.boundingBox())!.y)
}

async function openEpisodes(page: Page, playing: boolean) {
  await page.emulateMedia({ colorScheme: 'dark' })
  await open(page)
  const mini = page.getByRole('region', { name: 'Mini player' })
  if (playing) {
    await button(page, /^Play Episode 18\b/).tap()
    await expect(mini).toBeVisible()
  }
  return mini
}

async function openGrid(page: Page) {
  await button(page, 'Library').tap()
  await button(page, 'News and interviews, 18 podcasts').tap()
  // The cover is mounted two frames before the grid starts expanding.
  // WebKit can aim a tap at the heading while the cover is still clipped.
  const category = page.getByRole('region', { name: 'News and interviews' })
  await expect(category.locator('.category-body')).toHaveAttribute('data-phase', 'open')
  await finishTransitions(page)
  return category
}

async function openShow(page: Page) {
  await openGrid(page)
  await button(page, /^Show 2\b/).tap()
  await expect(page.getByRole('tab', { name: 'Episodes', exact: true })).toHaveAttribute('aria-selected', 'true')
}

for (const [width, height] of [[320, 700], [390, 844]]) {
  test.describe(`${width} × ${height}`, () => {
    test.use({ viewport: { width, height } })

    test('the active tab and player controls stay inside the phone', async ({ page }) => {
      await open(page)
      await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/)
      const sections = page.getByRole('navigation', { name: 'Sections' })
      await reachable(sections.getByRole('button'))
      await expect.poll(() => sections.evaluate(bar => innerHeight - bar.getBoundingClientRect().bottom)).toBeGreaterThan(20)
      // The highlight follows the selected tab, including after a move.
      await button(page, 'Downloads').tap()
      const active = sections.locator('button[aria-current=page]')
      await expect(active).toHaveAccessibleName('Downloads')
      await expect.poll(async () => {
        const tab = (await active.boundingBox())!
        const pill = (await sections.locator('.tab-bar-pill').boundingBox())!
        return Math.abs(tab.x + tab.width / 2 - pill.x - pill.width / 2)
      }).toBeLessThan(2)
      await button(page, 'Latest').tap()
      const filters = page.getByRole('group', { name: 'Quick filters' })
      // The chips may scroll on compact screens. The last choice must
      // remain reachable without scrolling the whole page sideways.
      await filters.evaluate(el => { el.scrollLeft = el.scrollWidth })
      await reachable(filters.getByRole('button').last())
      await filters.getByRole('button').last().tap()
      await expect(filters.getByRole('button').last()).toHaveAttribute('aria-pressed', 'true')
      await filters.getByRole('button', { name: 'All' }).tap()
      await button(page, /^Play Episode 18\b/).tap()
      await page.getByRole('region', { name: 'Mini player' }).getByRole('button', { name: /^Episode 18/ }).tap()
      await expect(button(page, 'Close now playing')).toBeVisible()
      if (width === 390) await page.setViewportSize({ width: 375, height: 667 })
      await expectOutputBesideClose(page)
      await reachable(page.getByRole('main').getByRole('button'))
      await reachable(page.getByRole('slider', { name: 'Seek' }))
      const foot = button(page, /Change speed/)
      await expect.poll(() => foot.evaluate(el => innerHeight - el.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(33)
    })

    for (const playing of [false, true]) {
      test(`show episodes wrap and scroll clear of the bars with playback ${playing ? 'on' : 'off'}`, async ({ page }) => {
        const mini = await openEpisodes(page, playing)
        await openShow(page)
        await expect(button(page, 'All')).toHaveAttribute('aria-pressed', 'true')
        const rows = page.getByRole('list', { name: 'Episodes', exact: true }).getByRole('listitem')
        await expect(rows).toHaveCount(13)
        expect((await button(page, 'Back to library').boundingBox())!.y).toBeGreaterThanOrEqual(47)
        const overlay = playing ? mini : page.getByRole('navigation', { name: 'Sections' })
        const clearBottom = (await overlay.boundingBox())!.y
        const middle = rows.nth(6)
        await checkCrossingTitle(page, middle, clearBottom)
        await checkUnderTabs(page, middle.getByRole('heading'), playing)
        await middle.evaluate(el => el.scrollIntoView({ block: 'start' }))
        await checkEpisodeLayout(middle, clearBottom)

        // Pass back over the same rows, then go all the way to the scroll limit.
        for (let i = 0; i <= 12; i++) {
          const row = rows.nth(i)
          if (i === 12) await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
          else await row.evaluate(el => el.scrollIntoView({ block: 'end' }))
          const lines = await checkEpisodeLayout(row, clearBottom)
          const day = 13 - i
          if (i > 0) {
            await expect(row.getByRole('heading')).toHaveText(new RegExp(`^Field notes ${day}\\b`))
            await expect(row.locator('time')).toHaveText(new RegExp(`^Nov ${day}(, 2025)?$`))
            await expect(row.locator('.episode-line p')).toHaveText(`1 hr ${day} min`)
            if (day % 3 === 1) expect(lines).toBeGreaterThanOrEqual(4)
          }
        }
        await rows.last().locator('.add-button').tap()
        await expect(rows.last().locator('.add-button')).toHaveAttribute('aria-pressed', 'true')
        await rows.last().locator('.play-ring').tap()
        await expect(mini).toContainText('Field notes 1 from the mountains')
      })

      test(`last row menu clears the bars with playback ${playing ? 'on' : 'off'}`, async ({ page }) => {
        await open(page)
        if (width === 320) await page.addStyleTag({ content: 'html { font-size: 20px }' })
        if (playing) {
          await button(page, /^Play Episode 18\b/).tap()
          await expect(page.getByRole('region', { name: 'Mini player' })).toBeVisible()
        }
        const last = page.getByRole('heading', { name: 'Earlier release 1', exact: true })
        await last.scrollIntoViewIfNeeded()
        await last.click({ button: 'right' })
        const menu = page.getByRole('dialog', { name: 'Earlier release 1', exact: true })
        await expect(menu.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
        await expect(menu.getByRole('button', { name: 'Remove ads', exact: true })).toBeAttached()
        await reachableInSheet(menu)
        await menu.getByRole('button', { name: 'Remove ads', exact: true }).tap()
        await expect(page.getByText(/^Ad removal queued/)).toBeVisible()
      })
    }

    test('chapter titles wrap without hiding the times or actions', async ({ page }) => {
      await open(page)
      await button(page, 'Library').tap()
      await page.getByRole('tab', { name: 'Audiobooks' }).tap()
      await button(page, 'Connect Audiobookshelf').tap()
      await button(page, /^Windward/).tap()
      await expect(button(page, 'Close now playing')).toBeVisible()
      await expectOutputBesideClose(page)
      await page.evaluate(() => window.dispatchEvent(new Event('chapters')))
      await button(page, /Show all chapters/).tap()
      const dialog = page.getByRole('dialog', { name: 'Chapters' })
      await expect(dialog.getByRole('listitem')).toHaveCount(2)
      await expect.poll(() => outputPlacement(page)).toEqual({ visible: false })
      await reachable(dialog.getByRole('button'))
      await expect(dialog.getByText('Across the bay to the other side of the island')).toBeInViewport()
      await expect(dialog.getByText('0:00', { exact: true })).toBeInViewport()
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      await dialog.getByRole('button', { name: 'Close', exact: true }).tap()
      await expectOutputBesideClose(page)
    })

    test('the offline notice clears the status bar and Settings', async ({ page }) => {
      await open(page)
      await page.evaluate(() => window.dispatchEvent(new Event('offline')))
      const notice = page.getByText(/You’re offline/)
      const gear = button(page, 'Settings')
      await expect(notice).toBeVisible()
      await reachable(gear)
      const text = (await notice.boundingBox())!
      const control = (await gear.boundingBox())!
      expect(text.y).toBeGreaterThanOrEqual(47)
      expect(text.x + text.width <= control.x || text.y >= control.y + control.height).toBe(true)
    })

    test('the category picker fits the details sheet', async ({ page }) => {
      await open(page)
      await button(page, 'Library').tap()
      await button(page, 'News and interviews, 18 podcasts').tap()
      await button(page, /^Show 1\b/).tap()
      await button(page, 'Show details').tap()
      const sheet = page.getByRole('dialog', { name: 'Show details' })
      await reachable(sheet.getByLabel('Category'))
      expect(await sheet.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    })
  })
}

test.describe('scrolling episode lists with animations enabled', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })

  for (const playing of [false, true]) {
    test(`Unplayed, Recently Added and feed results paint under the tabs with playback ${playing ? 'on' : 'off'}`, async ({ page }) => {
      await openEpisodes(page, playing)
      await openShow(page)
      await button(page, 'Unplayed').tap()
      await expect(button(page, 'Unplayed')).toHaveAttribute('aria-pressed', 'true')
      const episodes = page.getByRole('list', { name: 'Episodes', exact: true })
      await expect(episodes.getByRole('listitem')).toHaveCount(12)
      await checkUnderTabs(page, episodes.getByRole('heading', { name: /^Field notes 4 / }), playing)

      await page.getByRole('tab', { name: 'Recently Added' }).tap()
      const recent = page.getByRole('list', { name: 'Recently added' })
      await checkUnderTabs(page, recent.getByRole('heading', { name: /^Field notes 4 / }), playing)

      await page.getByRole('tab', { name: 'Episodes', exact: true }).tap()
      await button(page, 'Search episodes').tap()
      await page.getByRole('searchbox', { name: 'Search episodes' }).fill('Archive')
      await button(page, 'Search older episodes').tap()
      const more = page.getByRole('list', { name: 'More from the feed' })
      await checkUnderTabs(page, more.getByRole('heading', { name: /^Archive 4 / }), playing)
    })

    test(`Latest, In Progress and previews paint under the tabs with playback ${playing ? 'on' : 'off'}`, async ({ page }) => {
      await openEpisodes(page, playing)
      const latest = page.getByRole('list', { name: 'Latest episodes' })
      await checkUnderTabs(page, latest.getByRole('heading', { name: /^Episode 6 / }), playing)

      await button(page, 'Library').tap()
      await page.getByRole('tab', { name: 'In Progress' }).tap()
      const started = page.getByRole('list', { name: 'In progress' })
      await checkUnderTabs(page, started.getByRole('heading', { name: /^Episode 6 / }), playing)

      await button(page, 'Search').tap()
      await button(page, 'Mountain radio').tap()
      const preview = page.locator('main.preview').getByRole('list', { name: 'Episodes' })
      await checkUnderTabs(page, preview.getByRole('heading', { name: /^Archive 4 / }), playing)
    })
  }
})

test('the output picker clears book details and follows scrolling in landscape with large text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await button(page, 'Library').tap()
  await page.getByRole('tab', { name: 'Audiobooks' }).tap()
  await button(page, 'Connect Audiobookshelf').tap()
  await button(page, /^Windward/).tap()
  await expectOutputBesideClose(page)
  await button(page, 'Book details').tap()
  await expect.poll(() => outputPlacement(page)).toEqual({ visible: false })
  await button(page, 'Close').tap()
  await page.setViewportSize({ width: 844, height: 390 })
  await page.addStyleTag({ content: 'html { font-size: 20px }' })
  await expectOutputBesideClose(page)
  await button(page, /Change speed/).tap()
  const player = page.getByRole('main')
  await player.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(() => outputPlacement(page)).toEqual({ visible: false })
  await player.evaluate(el => { el.scrollTop = 0 })
  await expectOutputBesideClose(page)
})

test('holding a cover keeps category text out of the drag and drops the show in place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const mini = await openEpisodes(page, true)
  const category = await openGrid(page)
  const titles = category.locator('.podcast-title')
  const first = await titles.first().innerText()
  const second = await titles.nth(1).innerText()
  await expect(titles.nth(1)).toHaveCSS('-webkit-user-select', 'none')
  // Touch events keep targeting the original tile even after it goes out of sight.
  const held = category.locator('li:not(.drop-gap)').nth(1).locator('.podcast-artwork')
  const from = (await held.boundingBox())!
  const heading = category.locator('.category-name')
  const to = (await heading.boundingBox())!
  const finger = (box: typeof from) => ({ identifier: 1, clientX: box.x + box.width / 4, clientY: box.y + box.height / 2 })
  await held.dispatchEvent('touchstart', { touches: [finger(from)] })
  const lifted = page.locator('.dragged-podcast .podcast-title')
  await expect(lifted).toHaveText(second)
  await expect(heading).toHaveCSS('-webkit-user-select', 'none')
  await expect(lifted).toHaveCSS('-webkit-user-select', 'none')
  await expect(mini.locator('.mini-player-title')).toHaveCSS('-webkit-user-select', 'none')
  await held.dispatchEvent('touchmove', { touches: [finger(to)] })
  await expect(category.locator('li').first()).toHaveClass('drop-gap')
  await held.dispatchEvent('touchend', { touches: [], changedTouches: [finger(to)] })
  await expect(lifted).toHaveCount(0)
  await expect(titles.first()).toHaveText(second)
  await expect(titles.nth(1)).toHaveText(first)
})

// The WebKit regression left layout and hit testing intact but painted a blank
// cover. Sample inside the solid fixture just above the moving glass edge.
test('a cover crossing the tab bar still paints', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await button(page, 'Library').tap()
  await button(page, 'News and interviews, 18 podcasts').tap()
  const covers = page.getByRole('list', { name: 'News and interviews' }).locator('img')
  const bar = page.getByRole('navigation', { name: 'Sections' })
  const edge = await bar.evaluate(el => el.getBoundingClientRect().top)
  await expect(covers).toHaveCount(18)
  const index = await covers.evaluateAll((images, y) =>
    images.findIndex(image => image.getBoundingClientRect().top > y), edge)
  expect(index).toBeGreaterThanOrEqual(0)
  const cover = covers.nth(index)
  await cover.evaluate(async (node, y) => {
    await (node as HTMLImageElement).decode()
    const rect = node.getBoundingClientRect()
    window.scrollBy(0, rect.top + rect.height / 2 - y)
  }, edge)
  await expect.poll(() => cover.evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(edge - 16)
  const rect = (await cover.boundingBox())!
  expect(rect.y + rect.height).toBeGreaterThan(edge)
  const pixels = await page.screenshot({
    clip: { x: Math.round(rect.x + rect.width / 2), y: Math.round(edge) - 16, width: 4, height: 4 },
  })
  const [red, green, blue] = await page.evaluate(async png => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + png
    await image.decode()
    const context = document.createElement('canvas').getContext('2d')!
    context.drawImage(image, 0, 0)
    return [...context.getImageData(1, 1, 1, 1).data]
  }, pixels.toString('base64'))
  // The bar's fade tints the cover. Its magenta still distinguishes it
  // from a blank row in either theme without a pixel-perfect screenshot.
  expect(red - green).toBeGreaterThan(90)
  expect(blue - green).toBeGreaterThan(40)
})

test.describe('returning with animations enabled', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })

  test('the output picker follows the player through a notice and leaves with it', async ({ page }) => {
    await open(page)
    await button(page, /^Play Episode 18\b/).tap()
    const mini = page.getByRole('region', { name: 'Mini player' })
    await expect(mini).toBeVisible()
    expect(await outputPlacement(page)).toEqual({ visible: false })
    await mini.getByRole('button', { name: /^Episode 18/ }).tap()
    await expectOutputBesideClose(page)
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await expect(page.getByText(/You’re offline/)).toBeVisible()
    await expectOutputBesideClose(page)
    await page.evaluate(() => window.dispatchEvent(new Event('skippedAd')))
    const undo = button(page, 'Undo Skip')
    await reachable(undo)
    const offer = (await undo.boundingBox())!
    await expect.poll(async () => {
      const placement = await outputPlacement(page)
      if (!placement.visible) return 'missing'
      const { x, y, height } = placement
      return x >= offer.x + offer.width || y >= offer.y + offer.height || y + height <= offer.y
        ? 'clear' : { placement, offer }
    }).toBe('clear')
    await undo.tap()
    await expect(undo).toHaveCount(0)
    await button(page, 'Pause').tap()
    await expectOutputBesideClose(page)
    await button(page, 'Close now playing').tap()
    await expect(mini).toBeVisible()
    await expect.poll(() => outputPlacement(page)).toEqual({ visible: false })
  })

  test('an interrupted pull on Latest leaves Now Playing at the top without a refresh arrow', async ({ page }) => {
    await open(page)
    await button(page, /^Play Episode 18\b/).tap()
    const mini = page.getByRole('region', { name: 'Mini player' })
    await expect(mini).toBeVisible()
    const latest = page.getByRole('main')
    const finger = (clientY: number) => ({ identifier: 1, clientX: 150, clientY })
    await latest.dispatchEvent('touchstart', { touches: [finger(200)] })
    await latest.dispatchEvent('touchmove', { touches: [finger(580)] })
    const spinner = page.locator('.pull-refresh-spinner')
    expect((await spinner.boundingBox())!.height).toBeGreaterThan(100)

    // The original touch never ended. The next tap opens the full player.
    await mini.getByRole('button', { name: /^Episode 18/ }).tap()
    await expectOutputBesideClose(page)
    await expect(spinner).toBeHidden()
    expect((await page.getByRole('main').boundingBox())!.y).toBeCloseTo(0, 0)
    await reachable(page.locator('.now-playing-foot-row button'))
  })

  test('closing Now Playing leaves Latest at its previous scroll position', async ({ page }) => {
    await open(page)
    await button(page, /^Play Episode 18\b/).tap()
    const mini = page.getByRole('region', { name: 'Mini player' })
    await expect(mini).toBeVisible()
    const heading = page.getByRole('heading', { name: 'Episode 10', exact: true })
    await heading.evaluate(node => node.scrollIntoView({ block: 'center' }))
    const top = await heading.evaluate(node => node.getBoundingClientRect().top)
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    await mini.getByRole('button', { name: /^Episode 18/ }).tap()
    await button(page, 'Close now playing').tap()
    await expect(heading).toBeVisible()
    // Recheck after WebKit has applied its own scroll anchoring during the transition.
    await finishTransitions(page)
    expect(Math.abs(await heading.evaluate(node => node.getBoundingClientRect().top) - top)).toBeLessThan(2)
  })
})

test('pulling a show down keeps its cover tint behind the status bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openEpisodes(page, false)
  await openShow(page)
  const backdrop = page.locator('.subscribed-show .backdrop[data-loaded]')
  await expect(backdrop).toBeVisible()
  const back = button(page, 'Back to library')
  const resting = (await back.boundingBox())!.y
  const finger = (clientY: number) => ({ identifier: 1, clientX: 150, clientY })
  const show = page.locator('.subscribed-show')
  await show.dispatchEvent('touchstart', { touches: [finger(200)] })
  await show.dispatchEvent('touchmove', { touches: [finger(500)] })
  expect((await back.boundingBox())!.y).toBeGreaterThan(resting + 70)
  expect((await backdrop.boundingBox())!.y).toBeCloseTo(0, 0)
  await show.dispatchEvent('touchcancel', { touches: [] })
  await expect.poll(async () => (await back.boundingBox())!.y).toBeCloseTo(resting, 0)
  expect((await backdrop.boundingBox())!.y).toBeCloseTo(0, 0)
})

/** Each control of a sheet can be hit once the sheet, which may be taller than the screen, has scrolled to it. */
async function reachableInSheet(sheet: Locator) {
  for (const control of await sheet.getByRole('button').all()) {
    await control.evaluate(el => el.scrollIntoView({ block: 'nearest' }))
    await reachable(control)
  }
}

test.describe('the bottom sheet on the smallest phone', () => {
  test.use({ viewport: { width: 320, height: 568 } })

  test('holds a long title and every action, scrolls, and pulls down only from its top', async ({ page }) => {
    await open(page)
    await button(page, /^Play Episode 18\b/).tap()
    await expect(page.getByRole('region', { name: 'Mini player' })).toBeVisible()
    const heading = page.getByRole('heading', { name: /^Episode 6 / })
    await heading.scrollIntoViewIfNeeded()
    const scrolled = await page.evaluate(() => scrollY)
    await heading.click({ button: 'right' })
    const sheet = page.getByRole('dialog', { name: /^Episode 6 from the mountains/ })
    await expect(sheet.getByRole('button', { name: 'Remove ads', exact: true })).toBeAttached()
    await expect(sheet).toHaveAccessibleDescription('Show 6 · 59 min left')

    const box = (await sheet.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(47)
    expect(box.y + box.height).toBeGreaterThan(568 - 16)
    expect(box.y + box.height).toBeLessThanOrEqual(568)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
    // Nothing runs out of its control or past the sheet's sides, and every target is big enough.
    expect(await sheet.evaluate(el => {
      const outer = el.getBoundingClientRect()
      const problems: string[] = []
      for (const part of Array.from(el.querySelectorAll<HTMLElement>('h2, p, button, button span, small'))) {
        if (part.matches('[aria-label="Close"]')) continue
        const r = part.getBoundingClientRect()
        const around = part.closest('button')?.getBoundingClientRect() ?? outer
        if (r.left < around.left - 1 || r.right > around.right + 1 || r.top < around.top - 1 ||
          (part.closest('button') && r.bottom > around.bottom + 1) || part.scrollWidth > part.clientWidth + 1) problems.push(`cut off: ${part.textContent}`)
        if (part.matches('button') && (r.height < 44 || r.width < 44)) problems.push(`small: ${part.textContent}`)
      }
      if (document.documentElement.scrollWidth > innerWidth) problems.push('the page scrolls sideways')
      return problems
    })).toEqual([])
    const tiles = await Promise.all(['Play next', 'Add to queue', 'Download'].map(async name =>
      (await sheet.getByRole('button', { name, exact: true }).boundingBox())!))
    expect(new Set(tiles.map(tile => tile.y)).size).toBe(1)
    // Close is drawn smaller than its 44 point target.
    expect(await sheet.getByRole('button', { name: 'Close' }).evaluate(el => {
      const { left, top, width, height } = el.getBoundingClientRect()
      return [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([x, y]) =>
        el.contains(document.elementFromPoint(left + width / 2 + x, top + height / 2 + y)))
    })).toBe(true)

    await reachableInSheet(sheet)
    const last = sheet.getByRole('button', { name: 'Play Original', exact: true })
    const scroller = sheet.locator('.sheet-scroll')
    expect(await scroller.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
    await scroller.evaluate(el => { el.scrollTop = el.scrollHeight })
    const end = (await last.boundingBox())!
    expect(end.y + end.height).toBeLessThanOrEqual(568 - 34)
    expect(await page.evaluate(() => scrollY)).toBe(scrolled)

    const pullDown = async () => {
      const finger = (clientY: number) => ({ identifier: 1, clientX: 160, clientY })
      const on = sheet.getByRole('button', { name: 'Mark played' })
      await on.dispatchEvent('touchstart', { touches: [finger(250)], changedTouches: [finger(250)] })
      await on.dispatchEvent('touchmove', { touches: [finger(300)], changedTouches: [finger(300)] })
      await on.dispatchEvent('touchmove', { touches: [finger(420)], changedTouches: [finger(420)] })
      await on.dispatchEvent('touchend', { touches: [], changedTouches: [finger(420)] })
    }
    await pullDown()
    await expect(sheet).toBeVisible()
    await scroller.evaluate(el => { el.scrollTop = 0 })
    await pullDown()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^More actions for Episode 6 / })).toBeFocused()
  })

  test('holding a row opens the sheet, and letting go over an action chooses nothing', async ({ page }) => {
    await open(page)
    const heading = page.getByRole('heading', { name: 'Episode 14', exact: true })
    await heading.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 330))
    const { x, y } = (await heading.boundingBox())!
    await page.mouse.move(x + 20, y + 8)
    await page.mouse.down()
    const sheet = page.getByRole('dialog', { name: 'Episode 14', exact: true })
    await expect(sheet).toBeVisible()
    expect(await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('[role="dialog"] button'), [x + 20, y + 8])).toBe(true)
    await page.mouse.up()
    await expect(sheet).toBeVisible()
    await page.touchscreen.tap(160, 20)
    await expect(sheet).toHaveCount(0)
    // Opened and closed by touch, the row's hidden menu button stays out of sight.
    expect((await page.getByRole('button', { name: 'More actions for Episode 14' }).boundingBox())!.width).toBeLessThan(2)
  })
})

test('the sheet slides up, keeps the focus inside and slides away', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await page.getByRole('heading', { name: 'Episode 18', exact: true }).click({ button: 'right' })
  const sheet = page.getByRole('dialog', { name: 'Episode 18', exact: true })
  await expect(sheet).toBeFocused()
  await reachable(sheet.getByRole('button'))
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab')
    expect(await sheet.evaluate(el => el.contains(document.activeElement))).toBe(true)
  }
  await sheet.getByRole('button', { name: 'Add to queue' }).tap()
  await expect(page.locator('.sheet-layer')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'More actions for Episode 18' })).toBeFocused()
})
