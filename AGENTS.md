# Agent instructions

## Reading

- Search first, then read only what matches.
- Read a range of a large file, not all of it.
- Run `git diff --stat` before a diff, then diff only the files you need.
- Don't read again what is already in context.

## Graphify

Work from this worktree's root. Before exploring unfamiliar code, run `graphify query "feature or symbol" --budget 600`. Apply this to delegated investigations too. For shared changes, check `graphify callers NAME` or `graphify affected "NAME"`. Verify against source and use direct search if results are incomplete or unavailable.

Run `graphify update .` if the graph is missing or stale and before handing off uncommitted code. Keep graphs local. Once per clone, run `uv tool install graphifyy==0.9.132` and `bash scripts/setup-graphify.sh` to index this checkout and refresh on checkout, commit, merge and rewrite across linked worktrees, and to install the pre-push hook, which runs lint and the typecheck.
