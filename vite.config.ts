import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** `vite build --mode iphone` builds what the iPhone app's native shell bundles. */
const IPHONE = 'iphone'

// https://vite.dev/config/
export default defineConfig(({ mode }) =>
  mode === IPHONE
    ? {
        plugins: [react()],
        build: { outDir: 'dist-iphone' },
      }
    : {
        plugins: [react()],
      },
)
