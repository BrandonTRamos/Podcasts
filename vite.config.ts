import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * The client's builds: what the iPhone app's native shell bundles
 * (`capacitor.config.json`'s `webDir`). `vite build` is the app's, the only one
 * any signed build has. `vite build --mode simulator` is the simulator's, for
 * the UI tests on pull requests (docs/iphone/simulator.md): the same page, opened
 * by its own entry. `scripts/iphone/clientBuilds.test.ts` checks both.
 */
// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'simulator' ? [entry('/src/main.tsx', '/src/simulator/main.tsx')] : [])],
  build: { outDir: 'dist-iphone' },
}))

/** Opens the page with the script `to` in place of `from`. */
function entry(from: string, to: string): Plugin {
  return {
    name: 'tincan-entry',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const tag = `src="${from}"`
        if (!html.includes(tag)) throw new Error(`index.html has no ${tag}`)
        return html.replace(tag, `src="${to}"`)
      },
    },
  }
}
