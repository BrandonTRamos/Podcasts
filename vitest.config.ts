import react from '@vitejs/plugin-react'
import { globSync } from 'node:fs'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import type { Reporter } from 'vitest/node'

// Only the full CI run must exercise every suite. Local filters and the
// Amplify image (which may lack FFmpeg) can still run a subset.
const fullSuite: Reporter = {
  onTestRunEnd(modules, _, reason) {
    if (reason !== 'passed') return
    const expected = globSync('{src,amplify,scripts}/**/*.{test,spec}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}')
    const ran = new Set(modules.map(file => relative(process.cwd(), file.moduleId)))
    const missing = expected.filter(file => !ran.has(file))
    const skipped = modules.flatMap(file =>
      Array.from(file.children.allTests('skipped'), test => `${relative(process.cwd(), file.moduleId)} > ${test.fullName}`),
    )
    if (missing.length || skipped.length) {
      throw new Error(['CI missed tests:', ...missing, ...skipped].join('\n'))
    }
  },
}

// One project per deployable (see spec "Testing Decisions"), and one for the builds.
export default defineConfig({
  test: {
    allowOnly: false,
    expect: { requireAssertions: true },
    ...(process.env.TINCAN_FULL_TESTS === '1' ? { reporters: ['default', fullSuite] } : {}),
    projects: [
      {
        plugins: [react()],
        test: {
          name: 'client',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          setupFiles: ['src/test/setup.ts'],
        },
      },
      {
        resolve: {
          // Mirrors the `$amplify/*` path in amplify/tsconfig.json, used by function
          // handlers to import their generated env (`$amplify/env/<function>`).
          alias: { $amplify: fileURLToPath(new URL('./.amplify/generated', import.meta.url)) },
        },
        test: {
          name: 'backend',
          environment: 'node',
          include: ['amplify/**/*.test.ts'],
          setupFiles: ['amplify/test/setup.ts'],
        },
      },
      {
        // What the builds leave on disk, and the scripts that work on it.
        test: {
          name: 'builds',
          environment: 'node',
          include: ['scripts/**/*.test.ts'],
        },
      },
    ],
  },
})
