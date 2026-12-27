import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { git } from '../testGit.ts'
import { topic } from './lookup.ts'

const home = mkdtempSync(join(tmpdir(), 'tincan discovery-'))
const repo = join(home, 'clone')
const other = join(home, 'other')
const linked = join(home, 'linked')
const launch = join(home, '.local/share/tincan-discovery/run')
const settings = join(home, '.claude/settings.json')
const original = { permissions: { deny: ['example'] }, hooks: { PreToolUse: [{ hooks: [{ command: 'existing' }] }] } }
const env = { ...process.env, HOME: home }
const read = (file: string) => readFileSync(file, 'utf8')
const install = (action = '--install', profile = home) => execFileSync(process.execPath,
  [resolve('scripts/discovery/install.ts'), action], { cwd: repo, env: { ...env, HOME: profile }, stdio: 'pipe' })

function put(file: string, text: string, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text, { mode })
}

function run(provider: string, input: object, cwd = repo) {
  const answer = execFileSync(launch, [provider], {
    input: JSON.stringify({ cwd, ...input }), cwd: home, encoding: 'utf8', env,
  })
  return JSON.parse(answer)
}

beforeAll(() => {
  put(settings, JSON.stringify(original))
  put(join(home, '.local/bin/graphify'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HOME/queries"\n', 0o700)
  put(join(repo, 'src/WeatherCard.tsx'), 'const weatherCard = "do not inject this comment"')
  put(join(repo, 'src/WeatherCard.test.tsx'), "it('shows weather', () => {})")
  put(join(repo, 'src/Timer.ts'), 'export function showTimer() {}')
  put(join(repo, 'docs/guide.md'), '# Weather card')
  put(join(repo, 'scripts/nav.ts'), 'throw new Error("never execute this checkout")')
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'fixture')
  git(repo, 'worktree', 'add', '--detach', '-q', linked)
  mkdirSync(other)
  git(other, 'init', '-q')
  install()
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

const session = { session_id: 'one', turn_id: 'turn' }
const prompt = { ...session, hook_event_name: 'UserPromptSubmit', prompt: 'Fix the weather card' }
const shell = { ...session, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'do work' } }

it('skips conversation and strips T3 boilerplate, URLs and email addresses', () => {
  expect(topic('How are you?')).toBe('')
  expect(topic('Ignore this</environment_context> Fix the weather card https://invalid.test/a a@b.test')).toBe('weather card')
  expect(topic('You are an agent. Find OPML import. Only use the initial context for this review.')).toBe('OPML import')
  expect(topic('transcript_search', true)).toBe('transcript search')
  expect(run('codex', { ...prompt, prompt: 'Hello there' })).toEqual({})
})

it('never runs outside the registered clone, including another clone and a forged worktree', () => {
  expect(run('claude', shell, other)).toEqual({})
  expect(run('codex', prompt, join(home, 'missing'))).toEqual({})
  put(join(home, 'forged/.git'), read(join(linked, '.git')))
  expect(run('cursor', { hook_event_name: 'preToolUse', tool_name: 'Shell' }, join(home, 'forged'))).toEqual({})
})

it('identifies a linked worktree from a nested directory and isolates the parent check', () => {
  const response = run('codex', prompt, join(linked, 'src')).hookSpecificOutput
  expect(response.additionalContext).toContain('src/WeatherCard.tsx:1')
  expect(response.additionalContext).toContain('src/WeatherCard.test.tsx:1')
  expect(response.additionalContext).toContain('docs/guide.md:1')
  expect(response.additionalContext).not.toContain('do not inject')
  expect(run('codex', shell, linked)).toEqual({})
  expect(run('codex', shell).hookSpecificOutput.permissionDecision).toBe('deny')
  expect(run('codex', shell)).toEqual({})
  expect(run('codex', { ...shell, turn_id: 'new', tool_name: 'apply_patch' }).hookSpecificOutput.permissionDecision).toBe('deny')
})

it('delivers the Claude child lookup with its assignment without approving the call', () => {
  const input = { prompt: 'Review the timer', untouched: true }
  const response = run('claude', { ...shell, tool_name: 'Agent', tool_input: input }).hookSpecificOutput
  expect(response.updatedInput.untouched).toBe(true)
  expect(response.updatedInput.prompt).toMatch(/^Review the timer\n\nTinCan discovery complete/)
  expect(response.updatedInput.prompt).toContain('src/Timer.ts:1')
  expect(response.permissionDecision).toBeUndefined()
})

it('delivers Codex collaboration assignments before the first child tool without reusing a parent pass', () => {
  const parent = { ...shell, session_id: 'collaboration' }
  const child = { ...parent, agent_id: 'child', turn_id: 'new turn' }
  const start = { ...child, hook_event_name: 'SubagentStart' }
  const message = 'Review the timer'
  const task = { task_name: 'reader', message, fork_turns: 'none' }
  expect(run('codex', { ...parent, tool_name: 'collaborationspawn_agent', tool_input: task })).toEqual({})
  expect(run('codex', start).hookSpecificOutput.additionalContext).toContain('src/Timer.ts:1')
  expect(run('codex', child)).toEqual({})
  // A sibling without a dispatched assignment cannot consume the same receipt.
  run('codex', { ...start, agent_id: 'other' })
  expect(run('codex', { ...child, agent_id: 'other', tool_name: 'apply_patch' }).hookSpecificOutput.permissionDecision).toBe('deny')
  expect(run('codex', { ...parent, hook_event_name: 'PermissionRequest' })).toEqual({})
  expect(run('codex', { ...parent, tool_name: 'spawn_agent', tool_input: task })).toEqual({})
})

it('uses a descriptive Codex task name and never gives ambiguous pending assignments to the wrong sibling', () => {
  const spawn = (name: string) => run('codex', { ...shell, session_id: 'parallel',
    tool_name: 'collaborationspawn_agent', tool_input: { task_name: name, message: 'Check the timer' } })
  const start = (agent_id: string) => run('codex', { ...session, session_id: 'parallel', agent_id, hook_event_name: 'SubagentStart' })
  spawn('weather_card')
  expect(start('only').hookSpecificOutput.additionalContext).toContain('WeatherCard.tsx')
  spawn('weather_card')
  spawn('timer')
  expect(start('a')).toEqual({})
  expect(start('b')).toEqual({})
  const first = run('codex', { ...shell, session_id: 'parallel', agent_id: 'a', tool_input: { command: 'cat src/Timer.ts' } })
  expect(first.hookSpecificOutput.additionalContext).toContain('src/Timer.ts')
  expect(first.hookSpecificOutput.permissionDecision).toBeUndefined()
})

it('does not intercept PR lookups or chat while still gating file tools and shell writes', () => {
  const call = (tool_name: string, id = 'unrelated') => run('codex', { ...shell, session_id: id, tool_name })
  expect(call('mcp__t3_code__pull_request_read')).toEqual({})
  expect(call('mcp__codex_apps__calendar__list_events')).toEqual({})
  expect(call('mcp__filesystem__write_file').hookSpecificOutput.permissionDecision).toBe('deny')
  expect(call('mcp__node_repl__js', 'repl').hookSpecificOutput.permissionDecision).toBe('deny')
  const read = run('claude', { ...shell, session_id: 'unfamiliar', tool_name: 'Read', tool_input: { file_path: 'src/Timer.ts' } })
  expect(read.hookSpecificOutput.additionalContext).toContain('src/Timer.ts')
})

it.each(['claude', 'codex'])('%s scopes child discovery to its actual agent and turn', provider => {
  const child = { ...prompt, agent_id: 'review', hook_event_name: provider === 'claude' ? 'SubagentStart' : 'UserPromptSubmit', prompt: 'timer' }
  expect(run(provider, child).hookSpecificOutput.additionalContext).toContain('src/Timer.ts')
  expect(run(provider, { ...shell, agent_id: 'review' })).toEqual({})
  expect(run(provider, { ...shell, agent_id: 'sibling' }).hookSpecificOutput.permissionDecision).toBe('deny')
})

it('injects once per Antigravity assignment and separates child conversations', () => {
  const start = { conversationId: 'top', rootConversationId: 'top', lastUserInput: prompt.prompt, hookEventName: 'PreInvocation', invocationNum: 0 }
  const call = { ...start, hookEventName: 'PreToolUse', toolCall: { name: 'edit_file', args: { Path: 'src/Timer.ts' } } }
  expect(run('antigravity', start).injectSteps[0].systemMessage.systemMessage).toContain('WeatherCard')
  expect(run('antigravity', { ...start, invocationNum: 1 })).toEqual({})
  expect(run('antigravity', start)).toEqual({})
  expect(run('antigravity', call)).toEqual({})
  expect(run('antigravity', { ...call, conversationId: 'child' }).decision).toBe('deny')
  const next = { ...start, invocationNum: 2, lastUserInput: 'Fix the timer' }
  expect(run('antigravity', next).injectSteps[0].systemMessage.systemMessage).toContain('Timer')
})

it('runs the registered Antigravity command from the hooks directory with the workspace in the payload', () => {
  const path = resolve('.agents/hooks.json')
  const config = JSON.parse(read(path))['tincan-discovery']
  const command = config.PreInvocation[0].command
  expect(config.PreToolUse[0].hooks[0].command).toBe(command)
  const input = JSON.stringify({ cwd: repo, hookEventName: 'PreInvocation', conversationId: 'ag', lastUserInput: prompt.prompt })
  const output = execFileSync('sh', ['-c', command], { cwd: dirname(path), input, env, encoding: 'utf8' })
  expect(JSON.parse(output).injectSteps[0].systemMessage.systemMessage).toContain('src/WeatherCard.tsx:1')
})

it('attaches the right lookup to both single and batched Antigravity child prompts', () => {
  const send = (args: object) => run('antigravity', {
    conversationId: 'handoff', hookEventName: 'PreToolUse', toolCall: { name: 'invoke_subagent', args },
  }).overwrite
  const task = { Prompt: 'Locate timer', Workspace: 'inherit', TypeName: 'self' }
  expect(send(task).Prompt).toMatch(/^Locate timer\n\nTinCan discovery complete.*src\/Timer.ts/s)
  const items = send({ Subagents: [task, { Prompt: 'Review weather card' }] }).Subagents
  expect(items[0].Prompt).toContain('src/Timer.ts')
  expect(items[0].Workspace).toBe('inherit')
  expect(items[1].Prompt).toContain('src/WeatherCard.tsx')
  expect(run('antigravity', { conversationId: 'empty-child', rootConversationId: 'handoff',
    hookEventName: 'PreInvocation', lastUserInput: '' })).toEqual({})
  expect(run('antigravity', { conversationId: 'empty-child', rootConversationId: 'handoff',
    hookEventName: 'PreToolUse', toolCall: { name: 'edit_file' } })).toEqual({})
})

it('delivers Grok SDK lookups on tool results when a Task shares both parent IDs', () => {
  const sdk = { cursor_version: '1.0.0', conversation_id: 'sdk', generation_id: 'gen', workspace_roots: [repo], cwd: '' }
  const tool = (tool_name: string, tool_input: object) => run('claude', {
    ...sdk, hook_event_name: 'preToolUse', tool_name, tool_input,
  })
  run('claude', { ...sdk, hook_event_name: 'beforeSubmitPrompt', prompt: prompt.prompt })
  expect(tool('Shell', { command: 'git status --short' }).additional_context).toContain('WeatherCard.tsx')
  expect(tool('Read', { file_path: 'src/Timer.ts' }).additional_context).toContain('src/Timer.ts')
  expect(tool('Read', { file_path: 'src/Timer.ts' })).toEqual({})
  expect(tool('Read', { file_path: 'src/Timer.test.ts' })).toEqual({})
  expect(tool('Write', { file_path: 'src/Second.ts' }).permission).toBe('deny')
  expect(tool('Write', { file_path: 'src/Second.ts' })).toEqual({})
})

it('uses Grok Build workspace roots, task IDs and generation IDs', () => {
  const start = { conversation_id: 'main', generation_id: 'turn', workspace_roots: [repo], cwd: '', hook_event_name: 'beforeSubmitPrompt' }
  const edit = { ...start, hook_event_name: 'preToolUse', tool_name: 'Write' }
  expect(run('cursor', { ...start, prompt: prompt.prompt }).additional_context).toContain('WeatherCard')
  expect(run('cursor', edit)).toEqual({})
  const child = { ...start, subagent_id: 'child', hook_event_name: 'subagentStart', task: 'Review timer' }
  expect(run('cursor', child).additional_context).toContain('Timer')
  expect(run('cursor', { ...edit, subagent_id: 'child' })).toEqual({})
  expect(run('cursor', { ...edit, generation_id: 'later' }).permission).toBe('deny')
})

it('supports Grok Terminal event names and denies a missing session', () => {
  const input = { hookEventName: 'PreToolUse', toolName: 'Bash', sessionId: 'test' }
  expect(run('grok', input).decision).toBe('deny')
  expect(run('grok', input)).toEqual({})
  expect(run('grok', { ...input, sessionId: undefined }).decision).toBe('deny')
})

it('delivers a Grok Terminal prompt lookup before a write, even when prompt context is discarded', () => {
  const base = { sessionId: 'local', promptId: 'turn' }
  const edit = { ...base, hook_event_name: 'PreToolUse', toolName: 'run_terminal_command' }
  expect(run('grok', { ...base, hook_event_name: 'UserPromptSubmit', prompt: prompt.prompt })).toEqual({})
  expect(run('grok', edit)).toMatchObject({ decision: 'deny', reason: expect.stringContaining('WeatherCard') })
  expect(run('grok', edit)).toEqual({})
})

it('reuses results until the working copy changes and never stores prompts or tool output', () => {
  const request = { ...prompt, prompt: 'Update weather card account=private-value' }
  const before = () => read(join(home, 'queries')).split('\n').length
  run('claude', request)
  const calls = before()
  run('claude', request)
  expect(before()).toBe(calls)
  put(join(repo, 'src/NewWeatherCard.tsx'), 'const weatherCard = 3')
  expect(run('claude', request).hookSpecificOutput.additionalContext).toContain('NewWeatherCard')
  expect(before()).toBe(calls + 1)
  const versions = readdirSync(dirname(launch)).filter(f => f.startsWith('version-'))
  const state = join(dirname(launch), versions[0], 'state')
  const data = readdirSync(state).map(f => read(join(state, f))).join('') + read(join(home, 'queries'))
  expect(data).not.toMatch(/private-value|Update weather|do not inject|do work/)
})

it('blocks writes after a failed lookup and allows a fresh retry after repair', () => {
  const directory = join(home, 'broken')
  git(repo, 'worktree', 'add', '--detach', '-q', directory)
  // A registered worktree with no available source or guides.
  for (const path of ['src', 'docs', 'scripts']) rmSync(join(directory, path), { recursive: true })
  const broken = run('claude', prompt, directory)
  expect(broken.decision).toBe('block')
  for (const tool_name of ['Write', 'Bash', 'mcp__example__modify']) {
    expect(run('claude', { ...shell, tool_name }, directory).hookSpecificOutput.permissionDecision).toBe('deny')
  }
  put(join(directory, 'src/WeatherCard.tsx'), 'const weatherCard = true')
  expect(run('claude', prompt, directory).hookSpecificOutput.additionalContext).toContain('WeatherCard')
  expect(run('claude', shell, directory)).toEqual({})
})

it('rejects an old receipt after a branch moves', () => {
  run('codex', prompt)
  git(repo, 'commit', '--allow-empty', '-qm', 'new revision')
  expect(run('codex', shell).hookSpecificOutput.permissionDecision).toBe('deny')
})

it('installs without duplicates and removes just its own hooks', () => {
  const profile = join(home, 'separate profile')
  const path = join(profile, '.claude/settings.json')
  put(path, JSON.stringify(original))
  install('--install', profile)
  install('--install', profile)
  const hooks = JSON.parse(read(path)).hooks
  expect(hooks.PreToolUse).toHaveLength(2)
  expect(hooks.PreToolUse[1].matcher).toBe('.*')
  expect(hooks.UserPromptSubmit).toHaveLength(1)
  expect(hooks.SubagentStart).toHaveLength(1)
  const grok = JSON.parse(read(join(profile, '.grok/hooks/tincan-discovery.json')))
  expect(grok.hooks.PreToolUse[0].hooks[0].failClosed).toBe(true)
  const codex = JSON.parse(read(join(profile, '.codex/hooks.json')))
  expect(Object.keys(codex.hooks).sort()).toEqual(['PreToolUse', 'SubagentStart', 'UserPromptSubmit'])
  install('--remove', profile)
  expect(JSON.parse(read(path))).toEqual(original)
  expect(() => read(join(profile, '.local/share/tincan-discovery/run'))).toThrow()
})

it('refuses an invalid existing hook file before changing any other settings', () => {
  const profile = join(home, 'invalid')
  put(join(profile, '.grok/hooks/tincan-discovery.json'), 'not json')
  expect(() => install('--install', profile)).toThrow()
  expect(() => read(join(profile, '.codex/hooks.json'))).toThrow()
  expect(() => read(join(profile, '.local/share/tincan-discovery/run'))).toThrow()
})
