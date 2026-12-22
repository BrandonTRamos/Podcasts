#!/usr/bin/env bash
# Installs this repo's git hooks: the Graphify refresh, and the check before a push.
# Run once per clone. Git shares its hooks directory across linked worktrees.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
command -v graphify >/dev/null || { echo "Install graphifyy first" >&2; exit 1; }
if git config --get core.hooksPath >/dev/null; then
  echo "Custom core.hooksPath configured. Add these hooks to it manually." >&2
  exit 1
fi
common=$(git rev-parse --git-common-dir)
hooks=$common/hooks
events=(post-checkout post-commit post-merge post-rewrite pre-push)
mkdir -p "$hooks"
templates=$(mktemp -d)
trap 'rm -rf "$templates"' EXIT
cat > "$templates/post-checkout" <<'HOOK'
#!/bin/sh
# Graphify worktree refresh
# Git runs these hooks at the root of the affected working tree.
export PATH="$PATH:$HOME/.local/bin"
if ! graphify update . </dev/null >/dev/null; then
  echo "Graphify refresh failed. Run graphify update . before querying." >&2
fi
exit 0
HOOK
for event in post-commit post-merge post-rewrite; do
  cp "$templates/post-checkout" "$templates/$event"
done
cat > "$templates/pre-push" <<'HOOK'
#!/bin/sh
# Lint and types before a push
# Git runs this at the root of the working tree pushed from, and checks that
# tree as it stands. CI checks the commits themselves, and runs the tests.
pushes=
while read -r _ sha _; do
  # A deleted branch is all zeros.
  case $sha in *[!0]*) pushes=yes ;; esac
done
[ -n "$pushes" ] || exit 0

# npm writes this file once an install has finished.
if [ ! -e node_modules/.package-lock.json ]; then
  echo "Pushing without checking lint and types: no packages here. Run npm ci to check them." >&2
  exit 0
fi
if ! { npm run lint && npm run typecheck; } </dev/null >&2; then
  echo "Push stopped: lint or types failed." >&2
  exit 1
fi
HOOK

# Look at every hook before installing any.
for event in "${events[@]}"; do
  target=$hooks/$event
  if [[ -L $target ]] || { [[ -e $target ]] && ! cmp -s "$templates/$event" "$target"; }; then
    echo "Existing hook left untouched, and nothing installed: $target" >&2
    exit 1
  fi
done

graphify update .
for event in "${events[@]}"; do
  target=$hooks/$event
  if [[ ! -e $target ]]; then
    (set -C; cat "$templates/$event" > "$target")
  fi
  chmod +x "$target"
done
