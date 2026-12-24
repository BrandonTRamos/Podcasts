#!/usr/bin/env bash
# Install the user units only. Activation is a separate, explicit operation.
set -euo pipefail
cd "$(dirname "$0")/../.."
test -f node_modules/tsx/package.json || { echo "Run npm ci first" >&2; exit 1; }
units="$HOME/.config/systemd/user"
mkdir -p "$units" "$HOME/.local/share"
install -d -m 700 "$HOME/.config/tincan"
ln -sfnT "$PWD" "$HOME/.local/share/tincan-worker"
install -m 644 scripts/adSkipping/tincan-worker.{service,timer} "$units/"
