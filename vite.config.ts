import { existsSync, readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** The client's one build: what the iPhone app's native shell bundles (`capacitor.config.json`'s `webDir`). */
// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), {
    name: 'native-library-endpoint',
    generateBundle() {
      // Native authentication must never send a token to an endpoint chosen by the web view.
      if (this.environment.config.root !== process.cwd() || !existsSync('amplify_outputs.json')) return
      const { data } = JSON.parse(readFileSync('amplify_outputs.json', 'utf8'))
      if (data?.url) this.emitFile({ type: 'asset', fileName: 'library-endpoint.txt', source: data.url })
    },
  }],
  build: { outDir: 'dist-iphone' },
})
