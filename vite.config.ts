import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** The client's one build: what the iPhone app's native shell bundles (`capacitor.config.json`'s `webDir`). */
// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist-iphone' },
})
