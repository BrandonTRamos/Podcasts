// All providers use this same lookup. Never execute a file from the agent's
// checkout or put source text, tool arguments or the prompt in the cache.
import { readFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { kind } from '../nav.ts'
import { cache, digest, discover, revision, topic, worktree } from './lookup.ts'

type Input = Record<string, unknown>
type Provider = 'codex' | 'claude' | 'antigravity' | 'cursor' | 'grok'
type Installation = { common: string; state: string }

function string(...values: unknown[]) {
  return values.find((value): value is string => typeof value === 'string' && !!value) ?? ''
}

function fields(input: Input) {
  const call = input.toolCall as Input | undefined
  const tool = string(input.tool_name, input.toolName, call?.name)
  const args = (input.tool_input ?? input.toolInput ?? call?.args ?? {}) as Input
  const roots = input.workspace_roots ?? input.workspacePaths
  const cwd = string(input.cwd, input.workspaceRoot, Array.isArray(roots) && roots[0])
  const event = string(input.hook_event_name, input.hookEventName)
  const session = string(input.conversationId, input.conversation_id, input.session_id, input.sessionId)
  const agent = string(input.agent_id, input.subagent_id, input.agentId, input.subagentId, input.parent_tool_call_id)
  const turn = string(input.turn_id, input.generation_id, input.prompt_id, input.promptId)
  return { tool, args, cwd, event, session, agent, turn }
}

function context(provider: Provider, event: string, note: string) {
  switch (provider) {
    case 'antigravity': return { injectSteps: [{ systemMessage: { systemMessage: note } }] }
    case 'cursor': return { additional_context: note }
    case 'grok':
    case 'claude':
    case 'codex': return { hookSpecificOutput: { hookEventName: event, additionalContext: note } }
  }
}

function block(provider: Provider, event: string, reason: string) {
  if (provider === 'antigravity') return event === 'PreInvocation'
    ? { terminationBehavior: 'terminate', injectSteps: [{ errorMessage: { userMessage: reason } }] }
    : { decision: 'deny', reason }
  if (provider === 'cursor') return event === 'beforeSubmitPrompt'
    ? { continue: false, user_message: reason }
    : { permission: 'deny', agent_message: reason, user_message: reason }
  if (event === 'UserPromptSubmit') return { decision: 'block', reason }
  if (provider === 'grok') return { decision: 'deny', reason }
  if (event === 'SubagentStart') return context(provider, event, reason)
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
}

const failure = 'TinCan discovery failed. Check the worktree and run node scripts/nav.ts with the task topic, then retry.'
const workspaceTool = /^(?:bash|powershell|shell|exec_command|run_(?:terminal_)?command|apply_?patch|edit|multiedit|write|notebookedit|(?:delete|rename|move|create)_?file|replace_file_content|multi_replace_file_content|str_replace)/i

function canChangeFiles(tool: string, args: Input) {
  if (workspaceTool.test(tool)) return true
  if (!/^(mcp[_:]|call_mcp_tool)/i.test(tool)) return false
  // Scope connected tools to file operations and execution, leaving issue,
  // PR, calendar and other unrelated calls alone.
  const name = tool === 'call_mcp_tool'
    ? string(args.ToolName, args.tool_name, args.name)
    : tool.split(/__|:/).at(-1)!
  return !name || workspaceTool.test(name) || /^(?:modify|append|replace|patch|terminal|execute|js|run_code)$|(?:write|update|append|modify|replace|patch)_?file/i.test(name)
}

function informational(args: Input) {
  return /^(?:pwd|ls|git (?:status|ls-files|log|diff|rev-parse)|cat|head|tail|rg)(?: [\w./-]+)*$/.test(string(args.command, args.CommandLine))
}

// Claude's SubagentStart and some Antigravity child events omit the
// assignment. Preserve every unrelated option when handing off a lookup.
function dispatch(provider: Provider, tool: string, args: Input, run: (query: string) => string) {
  if (provider === 'antigravity' && tool === 'invoke_subagent') {
    const single = string(args.Prompt, args.prompt)
    if (single) {
      const key = typeof args.Prompt === 'string' ? 'Prompt' : 'prompt'
      return { overwrite: { [key]: single + '\n\n' + run(topic(single, true)) } }
    }
    const field = Array.isArray(args.Subagents) ? 'Subagents' : 'subagents'
    const tasks = args[field]
    if (!Array.isArray(tasks)) return
    const updated = tasks.map((item: Input) => {
      const key = typeof item.Prompt === 'string' ? 'Prompt' : 'prompt'
      const prompt = string(item[key])
      if (!prompt) return item
      return { ...item, [key]: prompt + '\n\n' + run(topic(prompt, true)) }
    })
    return { overwrite: { ...args, [field]: updated } }
  }
  if (provider === 'codex' || provider === 'antigravity' || !/^(?:agent|task|spawn_agent)$/i.test(tool)) return
  const field = typeof args.prompt === 'string' ? 'prompt' : 'task'
  const assignment = string(args[field])
  if (!assignment) return
  const note = run(topic(assignment, true))
  const updatedInput = { ...args, [field]: assignment + '\n\n' + note }
  if (provider === 'cursor') return { updated_input: updatedInput }
  return { hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    // Omit permissionDecision to retain Claude's own permission checks.
    updatedInput,
  } }
}

function targetOf(args: Input) {
  const path = string(args.file_path, args.path, args.Path, args.TargetFile, args.target_file,
    string(args.command, args.CommandLine).match(/[\w./-]+\.(?:tsx?|css|swift|md|py|yml)\b/)?.[0])
  if (!path) return ''
  const target = relative(process.cwd(), resolve(path))
  return target.startsWith('..') ? '' : target.replace(/(\.(?:spec|test))?\.[^.]+$/, '')
}

// The local Grok Build SDK can reuse both IDs across a Task tree without
// reporting Task creation. A child opening a different file still gets its
// own lookup. Repeated reads and the matching test share that lookup.
function subject(target: string) {
  const name = basename(target)
  return topic(/^(handler|resource|index|README)$/.test(name) ? basename(dirname(target)) + ' ' + name : name, true)
}

function fileLookup(target: string, actor: string, head: string, store: ReturnType<typeof cache>, pending?: string) {
  const scope = JSON.stringify([actor, target])
  if (!pending && store.load(scope)?.head === head) return
  const note = pending ?? discover(subject(target), head, store)
  store.save(scope, { head, key: digest(target), time: Date.now() })
  if (pending) return note
  // For additional files, keep just the first code, test and doc hit.
  const [header, ...leads] = note.split('\n')
  const first = new Map<string, string>()
  for (const location of leads) {
    const path = location.replace(/:\d+$/, '')
    const group = kind(path)
    const exact = path.replace(/(\.(?:spec|test))?\.[^.]+$/, '') === target
    if (group && (!first.has(group) || exact)) first.set(group, location)
  }
  return [header, ...first.values()].join('\n')
}

export function handle(provider: Provider, input: Input, config: Installation) {
  const { tool, args, cwd, event, session, agent, turn } = fields(input)
  const prompt = /^(UserPromptSubmit|beforeSubmitPrompt|PreInvocation)$/.test(event)
  const child = /^(SubagentStart|subagentStart)$/.test(event)
  const before = /^(PreToolUse|preToolUse)$/.test(event)
  if (!prompt && !child && !before) return {}
  let root: string | undefined
  try {
    root = worktree(cwd.startsWith('file://') ? fileURLToPath(cwd) : cwd, config.common)
  } catch {
    // A removed/inaccessible workspace is not evidence this is TinCan.
    return {}
  }
  if (!root) return {}

  process.chdir(root)
  const store = cache(config.state)
  const actor = JSON.stringify([root, provider, session, agent, turn])
  const previous = store.load(actor)
  const family = (head: string) => JSON.stringify([root, provider, string(input.rootConversationId, session), head])
  if (prompt || child) {
    const request = string(input.prompt, input.lastUserInput, input.task, input.userPrompt)
    const nativeChild = input.rootConversationId && input.rootConversationId !== session
    if ((child || provider === 'antigravity') && !request) {
      if (session && (agent || nativeChild) && !previous) {
        const head = revision()
        const note = store.claim(family(head))
        if (note !== undefined) store.save(actor, { head, key: digest(actor), time: Date.now() })
        if (note) return context(provider, event, note)
      }
      return {}
    }
    const query = topic(request, child || !!agent || !!nativeChild)
    if (!query) {
      store.clear(actor)
      return {}
    }
    const head = revision()
    const key = digest(query)
    const repeat = provider === 'antigravity' && previous?.key === key && previous.head === head
    if (repeat && input.invocationNum !== 0) return {}
    store.clear(actor)
    const note = discover(query, head, store)
    // The standalone Grok Terminal UI discards context on prompt submission.
    // Carry it forward to the first tool where the client can deliver it.
    const pending = (provider === 'grok' || (provider === 'cursor' && input.cursor_version === '1.0.0')) && prompt
    if (session) store.save(actor, { head, key, time: Date.now(), sent: digest(note), context: pending ? note : undefined })
    if (repeat && previous.sent === digest(note)) return {}
    if (pending && provider === 'grok') return {}
    return context(provider, event, note)
  }

  // Unlike classic spawn_agent, Codex collaboration children can start
  // without UserPromptSubmit. Never rewrite the provider's assignment.
  if (provider === 'codex' && /^collaboration[.]?spawn_agent$/.test(tool)) {
    const name = string(args.task_name).replace(/[_-]+/g, ' ')
    const message = string(args.message)
    if ((!name && !message) || !session) return {}
    const head = revision()
    // The task name may be the only descriptive field in a live dispatch.
    const label = topic(name, true)
    const query = label !== 'repository navigation' && label.includes(' ') ? label : topic(message || name, true)
    store.issue(family(head), discover(query, head, store))
    return {}
  }

  const launches: string[] = []
  const childInput = dispatch(provider, tool, args, query => {
    const head = revision()
    const note = discover(query, head, store)
    if (session) launches.push(family(head))
    return note
  })
  if (childInput) {
    for (const launch of launches) store.issue(launch)
    return childInput
  }
  const guarded = canChangeFiles(tool, args)
  const target = targetOf(args)
  const byFile = provider === 'cursor' && input.cursor_version === '1.0.0' && !!target
  const firstRead = provider !== 'antigravity' && target && /^(?:Read|read_file|view_file)$/i.test(tool) && !previous
  if (!guarded && !previous?.context && !byFile && !firstRead) return {}
  if (!session) return block(provider, event, failure)
  const head = revision()
  if (previous?.head === head) {
    const note = byFile ? fileLookup(target, actor, head, store, previous.context) : previous.context
    if (!note) return {}
    if (previous.context) store.save(actor, { ...previous, context: undefined })
    // A read can deliver the context with its result. For a possible mutation
    // give the locations to the agent before the operation takes effect.
    if (!guarded || informational(args)) {
      return context(provider, event, note)
    }
    return block(provider, event, note + '\nReview these leads and retry.')
  }

  // Resumed sessions, tools after a checkout, or children missing a prompt
  // event. Refuse this operation once so the agent sees leads before retrying.
  const query = subject(target)
  const note = discover(query, head, store)
  if (byFile) fileLookup(target, actor, head, store, note)
  store.save(actor, { head, key: digest(query), time: Date.now() })
  return guarded && (provider === 'antigravity' || !informational(args))
    ? block(provider, event, note + '\nRetry the operation after reviewing these leads.')
    : context(provider, event, note)
}

if (import.meta.main) {
  let provider = process.argv[2] as Provider
  let event = 'PreToolUse'
  try {
    const input = JSON.parse(readFileSync(0, 'utf8')) as Input
    event = fields(input).event
    if (provider === 'claude' && (input.cursor_version || input.conversation_id)) provider = 'cursor'
    // Grok's Terminal UI also imports other providers' files. Its native
    // registration handles the event once, using the Terminal UI contract.
    const imported = process.env.GROK_HOOK_EVENT && provider !== 'grok'
    const config = JSON.parse(readFileSync(join(import.meta.dirname, 'installation.json'), 'utf8')) as Installation
    console.log(JSON.stringify(imported ? {} : handle(provider, input, config)))
  } catch {
    // Hooks that ignore failed processes require a successful JSON denial.
    console.log(JSON.stringify(block(provider, event, failure)))
  }
}
