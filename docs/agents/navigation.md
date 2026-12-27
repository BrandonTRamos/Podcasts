# Navigation

## Once per clone

Use Node 24 from [the repo pin](../../.nvmrc). From the worktree root run

```sh
uv tool install graphifyy==0.9.132
bash scripts/setup-graphify.sh
```

The [installer](../../scripts/setup-graphify.sh) indexes this checkout and shares hooks across linked worktrees. Checkout, commit, merge and rewrite refresh that worktree’s local graph. Pre-push checks lint and types when packages are installed. CI checks the pushed commits and runs tests. Preserve existing custom hooks if setup reports a conflict.

For automatic lookups and edit checks, see [provider setup and troubleshooting](discovery.md).

## Find a change

`node scripts/nav.ts "feature or UI text"` needs no npm install. The [lookup](../../scripts/nav.ts) combines the required Graphify query with current file names, source, test cases and headings. Expect up to five implementation, three test and two documentation hits in that order. Confirm the match, its callers and the [tests](../tests.md). If Graphify is unavailable, text search still works.

| Starting point | Next read |
|---|---|
| Symbol | `graphify def NAME`, then `graphify callees NAME` or `graphify callers NAME`. Qualify ambiguous names with `FILE:NAME`. Use `graphify chain FROM TO` to trace a call path. |
| Module or large file | `graphify importers FILE` or `graphify outline FILE`. Filter a long outline with `rg`. |
| Screen or control | Follow JSX labels and classes into `src/styles/`. Preserve [CSS import order](../../src/index.css). |
| App boundary | [Services](../../src/services.ts) connects screens to the [iPhone assembly](../../src/iphoneAssembly.ts). Follow [native bridge](../../src/native/bridge.ts) adapters into Swift, or [Amplify](../../src/amplifyServices.ts) into `amplify/functions/` and its handler factories. |
| Rule or runbook | Use the [glossary](../../CONTEXT.md), [topic list](../../README.md#more) or [iPhone index](../iphone/README.md). Find headings with `rg -n '^#+ ' FILE`. |

## Read a match

Pass one or more locations from search results or local Markdown links. For example,

```sh
node scripts/read.ts docs/iphone/downloads.md#what-deletes-a-file
```

[The reader](../../scripts/read.ts) shows the innermost declaration or the enclosing test using the installed TypeScript compiler, an indented Swift method, or Markdown to the next heading. It labels partial windows and shows line ranges. Check the parent section for shared rules. If the range is known, use `sed -n 'START,ENDp' FILE` directly. For a large diff, check `git diff --stat` then `git diff -U2 -- PATH` and expand as needed.

## Search gaps

For a broad query try `node scripts/nav.ts --more "same words"` for the next locations without repeating the first page. For a miss try a shorter phrase, a symbol or the exact visible label.

Use `rg -il 'term' src amplify ios scripts` for paths, then `rg -n -F 'literal' FILE` for lines. Include hidden workflows by naming `.github/workflows`. `graphify tests NAME` can miss tests driven through fakes or native callbacks. Search the observable behavior too. A missing graph edge cannot rule out a caller.

Name `.scratch/` (including the [original spec](../../.scratch/tincan-podcast-app/spec.md)), `package-lock.json` or the history files (`docs/regression-history.md` and `docs/iphone/*-history.md`) explicitly to search them. [Search exclusions](../../.ignore) do not change Git tracking. `git grep` includes tracked history and lockfiles unless scoped.
