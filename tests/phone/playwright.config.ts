import { defineConfig } from '@playwright/test'

export default defineConfig({
  forbidOnly: true,
  workers: 1,
  use: {
    browserName: 'webkit', isMobile: true, hasTouch: true, locale: 'en-US',
    reducedMotion: 'reduce', serviceWorkers: 'block',
  },
})
