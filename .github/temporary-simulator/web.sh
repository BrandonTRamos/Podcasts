#!/usr/bin/env bash
set -euo pipefail
test ! -e amplify_outputs.json
here=.github/temporary-simulator
node --import tsx --test "$here/fixtures.test.ts"
python3 -B "$here/test_server.py"
node_modules/.bin/tsc -p "$here/tsconfig.json"
original=$(mktemp)
cp index.html "$original"
trap 'cp "$original" index.html; rm -f "$original"' EXIT
sed 's|/src/main.tsx|/.github/temporary-simulator/handover.tsx|' "$original" >index.html
node_modules/.bin/vite build
node_modules/.bin/cap sync ios
git diff --exit-code -- ios
grep -qrF 'A-shelf-cover' ios/App/App/public/assets
if grep -qrE 'amazonaws\.com|fake-auth-session|FakeNativeBridge' ios/App/App/public/assets; then
  echo "::error::Unexpected dependency in the simulator bundle"
  exit 1
fi
