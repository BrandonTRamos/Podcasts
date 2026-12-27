# Automatic discovery

## Install or refresh

From the root of a trusted TinCan checkout, with Node 24 and `npm ci` complete, review [the installer](../../scripts/discovery/install.ts), [the hook](../../scripts/discovery/hook.ts), [the lookup](../../scripts/discovery/lookup.ts) and [navigation](../../scripts/nav.ts). Run

```sh
node scripts/discovery/install.ts --install
```

Use [Graphify setup](navigation.md#once-per-clone) for graph hints. A missing graph still permits live text search. Review only the TinCan entries in Codex’s `/hooks`, then start fresh agent sessions. Repeat the install after changing the runner, its navigation code or the Node installation. Run `node scripts/discovery/install.ts --remove` to unregister this clone and remove the installed runner.

The installer compiles a local copy under `~/.local/share/tincan-discovery/` and merges command registrations into user settings. Each launch checks the clone’s Git directory and linked worktree registration. Separate clones and nested repositories are out of scope. The installed runner reads the current checkout as data. It never executes the checkout’s copy of the lookup.

## Provider behavior

| Provider | How discovery reaches an agent |
|---|---|
| [Codex](https://learn.chatgpt.com/docs/hooks) | User hooks in `~/.codex/hooks.json`. Classic children submit their own prompt. Collaboration children receive locations at startup without rewriting their assignment. Ambiguous simultaneous starts fall back to a tool lookup. |
| [Claude Code](https://code.claude.com/docs/en/hooks) | User hooks in `~/.claude/settings.json`. Prompt submission supplies parent results. The Agent tool gets the child’s lookup appended to its own assignment. |
| [Antigravity](https://antigravity.google/docs/hooks/?tab=cli) | The [workspace hooks](../../.agents/hooks.json) run before model calls and tool use. Child prompts receive their own results at dispatch. Older branches need the workspace file. |
| [Grok Build SDK](https://docs.grok.com/build/agents-window/sdk/typescript) | The local SDK reads the same Claude user hooks through its compatibility layer. Keep the explicit tool matcher. The tested SDK discards prompt-hook output and can share parent IDs with a Task child. The first tool delivers pending results. A newly opened file gets a short targeted lookup even if no child-start event arrived. |
| [Grok Terminal UI](https://docs.grok.com/build/features/hooks) | Native `~/.grok/hooks/tincan-discovery.json` handles the terminal contract. Imported copies stay silent. Folder trust still applies. |

These registrations need no workflow, provider or permission changes in T3. The hooks never grant permission for a tool.

## If an operation is blocked

A coding prompt normally receives a short list of source, test and documentation locations. Treat locations as leads. Follow the [manual path](navigation.md#find-a-change) if they miss the assignment. Ordinary chat skips the lookup. A successful search without a direct match returns starting points for a narrower search.

For a resumed session, a changed revision or an agent still missing its lookup, a tool hook can return locations with a read, or deny a possible write once so the agent can review the leads and retry. An actual lookup error blocks covered operations until the underlying problem is fixed. Confirm the checkout, Node installation and `node scripts/nav.ts "topic"` first. Never bypass the normal permission checks.

Enforcement depends on events the host emits. Disabled or untrusted hooks, tool paths outside that API and host failures can prevent it. In particular, Antigravity ignores a hook that fails to start or times out. An SDK child with shared IDs and no target file cannot be distinguished from its parent until it touches a new target.

## Local state and tests

The cache holds timestamps, hashes and file locations. Prompts, shell commands and source excerpts are excluded. Reuse checks the worktree, commit, query and file metadata. A new successful lookup prunes records older than one day.

```sh
npm --silent test -- scripts/discovery/discovery.test.ts scripts/nav.test.ts
```

The tests use disposable repositories and settings. They do not start a paid model or change the developer’s account.
