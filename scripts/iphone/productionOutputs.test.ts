import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { build, type Rolldown } from 'vite'
import { outputsIn } from './productionOutputs.ts'

// The backend's configuration, read back out of a script the web app serves. Each
// script here is really built, importing the file as src/main.tsx does, so the
// tests hold for whatever form the bundler gives it.

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

async function builtWith(outputs: unknown): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'tincan-outputs-'))
  dirs.push(root)
  if (outputs) writeFileSync(join(root, 'amplify_outputs.json'), JSON.stringify(outputs))
  writeFileSync(
    join(root, 'main.js'),
    `const outputs = Object.values(import.meta.glob('./amplify_outputs.json', { eager: true }))[0]?.default
     globalThis.configure(outputs ?? { auth: 'none', data: 'none' })`,
  )
  const result = (await build({
    root,
    configFile: false,
    logLevel: 'error',
    build: { write: false, rolldownOptions: { input: join(root, 'main.js') } },
  })) as Rolldown.RolldownOutput
  return result.output[0].code
}

/** Every kind of value the file holds, with a data part long enough to be bundled as text. */
const outputs = {
  auth: {
    user_pool_id: 'us-east-1_example',
    user_pool_client_id: 'client',
    mfa_methods: [],
    username_attributes: ['email'],
    password_policy: { min_length: 8, require_numbers: true },
    unauthenticated_identities_enabled: false,
  },
  data: {
    url: 'https://example.com/graphql',
    default_authorization_type: 'AMAZON_COGNITO_USER_POOLS',
    model_introspection: {
      version: 1,
      models: Object.fromEntries(
        Array.from({ length: 200 }, (_, i) => [`Model${i}`, { name: `It's "quoted" \`${i}\` \\ \${x}`, isArray: false, key: null }]),
      ),
    },
  },
  version: '1.5',
}

describe("reading the backend's configuration out of a built script", () => {
  it('gives back the file the script was built with', async () => {
    expect(outputsIn(await builtWith(outputs))).toEqual(outputs)
  })

  it('gives back a short one too', async () => {
    const short = { auth: outputs.auth, data: { url: 'https://example.com/graphql', model_introspection: {} }, version: '1.5' }

    expect(outputsIn(await builtWith(short))).toEqual(short)
  })

  it('fails on a script built without one', async () => {
    const script = await builtWith(null)

    expect(() => outputsIn(script)).toThrow(/no backend configuration/i)
  })
})
