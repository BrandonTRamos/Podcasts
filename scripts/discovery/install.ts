// Install a reviewed snapshot, separate from editable checkout files. No T3
// configuration is involved. Antigravity reads the project's .agents/hooks.json.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

type Provider = 'codex' | 'claude' | 'grok'
type Hook = { matcher?: string; command?: string; hooks?: Hook[]; failClosed?: boolean }
type Settings = { hooks?: Record<string, Hook[]> }
const home = homedir()
const install = join(home, '.local/share/tincan-discovery')
const launcher = join(install, 'run')
const files: Record<Provider, string> = {
  codex: '.codex/hooks.json',
  // The Grok Build SDK also loads this user layer. Its Terminal UI uses
  // a different contract and reports errors for native Cursor entries.
  claude: '.claude/settings.json',
  grok: '.grok/hooks/tincan-discovery.json',
}

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

function replace(path: string, text: string, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, text, { mode, flag: 'wx' })
  renameSync(temp, path)
}

// Change only our own registrations. Never replace another hook or reset
// plugin/permission settings. Refuse unsupported shapes before any writes.
function settings(provider: Provider, remove: boolean) {
  const path = join(home, files[provider])
  const existing = lstatSync(path, { throwIfNoEntry: false })
  if (existing && !existing.isFile()) throw new Error('Expected a regular settings file at ' + path)
  const original = existing ? readFileSync(path, 'utf8') : undefined
  const config: Settings = original ? JSON.parse(original) : {}
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid settings at ' + path)
  const previous = JSON.stringify(config)
  const hooks = config.hooks ??= {}
  if (typeof hooks !== 'object' || Array.isArray(hooks)) throw new Error('Invalid hooks at ' + path)
  const command = quote(launcher) + ' ' + provider
  const events = ['UserPromptSubmit', 'SubagentStart', 'PreToolUse']
  for (const event of events) {
    const handlers = hooks[event] ?? []
    if (!Array.isArray(handlers)) throw new Error('Invalid ' + event + ' configuration at ' + path)
    const keep = handlers.filter(h => !(h.hooks?.length === 1 && h.hooks[0].command === command))
    if (!remove) {
      const handler = { type: 'command', command, timeout: 12, ...(provider === 'grok' ? { failClosed: true } : {}) }
      // Cursor SDK recognizes Claude settings only if a group has a matcher.
      keep.push({ ...(provider === 'claude' && event === 'PreToolUse' ? { matcher: '.*' } : {}), hooks: [handler] })
    }
    if (keep.length) hooks[event] = keep
    else delete hooks[event]
  }
  if (Object.keys(hooks).length === 0) delete config.hooks
  const empty = Object.keys(config).length === 0
  return () => {
    if (JSON.stringify(config) === previous || (remove && !existing)) return
    if ((existsSync(path) ? readFileSync(path, 'utf8') : undefined) !== original) throw new Error('Settings changed during install at ' + path)
    if (remove && empty) rmSync(path, { force: true })
    else replace(path, JSON.stringify(config, null, 2) + '\n')
  }
}

async function activate(common: string) {
  const ts = (await import('typescript')).default
  const dir = mkdtempSync(join(install, 'version-'))
  mkdirSync(join(dir, 'discovery'), { mode: 0o700 })
  // Compile once. This saves starting the TypeScript loader for every
  // tool and keeps the installed hooks independent of node_modules.
  for (const path of ['nav.ts', 'discovery/lookup.ts', 'discovery/hook.ts']) {
    const source = readFileSync(join(import.meta.dirname, '..', path), 'utf8')
    const module = ts.transpileModule(source, { fileName: path, compilerOptions: {
      target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, rewriteRelativeImportExtensions: true,
    } })
    replace(join(dir, path.replace(/\.ts$/, '.js')), module.outputText)
  }
  replace(join(dir, 'package.json'), '{"type":"module"}\n')
  replace(join(dir, 'discovery/installation.json'), JSON.stringify({ common, state: join(dir, 'state') }))
  const binary = (name: string) => execFileSync('sh', ['-c', 'command -v "$1"', 'sh', name], { encoding: 'utf8' }).trim()
  const paths = [dirname(process.execPath), dirname(binary('git')), join(home, '.local/bin'), '/usr/bin', '/bin']
  const entry = join(dir, 'discovery/hook.js')
  const script = [
    '#!/bin/sh',
    'export PATH=' + quote([...new Set(paths)].join(':')),
    'unset NODE_OPTIONS NODE_PATH GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR',
    'exec ' + quote(process.execPath) + ' ' + quote(entry) + ' "$@"',
  ].join('\n') + '\n'
  replace(launcher, script, 0o700)
  return dir
}

// Keep the previous version while an in-flight process may still be using it.
function retire(current: string | undefined) {
  for (const name of readdirSync(install)) {
    if (!/^version-[a-zA-Z0-9]{6}$/.test(name)) continue
    const dir = join(install, name)
    if (dir === current || !lstatSync(dir).isDirectory()) continue
    if (current && Date.now() - lstatSync(dir).mtimeMs < 60_000) continue
    if (existsSync(join(dir, 'discovery/installation.json'))) rmSync(dir, { recursive: true, force: true })
  }
}

async function main(action: string) {
  if (!['--install', '--remove'].includes(action)) throw new Error('Choose --install or --remove')
  if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Use Node 24 from .nvmrc')
  const common = realpathSync(execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim())
  const owner = join(install, 'clone')
  const remove = action === '--remove'
  if (existsSync(owner) && readFileSync(owner, 'utf8') !== common) throw new Error('Another clone owns the installation')
  if (remove && !existsSync(owner)) return
  const commits = (Object.keys(files) as Provider[]).map(provider => settings(provider, remove))
  let current: string | undefined
  if (!remove) {
    mkdirSync(install, { recursive: true, mode: 0o700 })
    replace(owner, common)
    current = await activate(common)
  }
  for (const commit of commits) commit()
  if (remove) {
    rmSync(launcher, { force: true })
    rmSync(owner, { force: true })
  }
  retire(current)
  console.log(remove ? 'Removed TinCan hook registrations.' : 'Installed TinCan discovery. Review the three Codex hooks via /hooks before use.')
}

if (import.meta.main) await main(process.argv[2])
