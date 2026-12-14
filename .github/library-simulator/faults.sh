#!/usr/bin/env bash
set -euo pipefail
work=$(mktemp -d "$RUNNER_TEMP/faults.XXXXXX")
trap 'rm -rf "$work"' EXIT
cp -R ios/App "$work/App"
# AppTests uses Debug, whose project configuration lives one level above App.
cp ios/debug.xcconfig "$work/"
# The disposable target breaks three independent invariants. A compile failure is not a negative control.
python3 - "$work/App/App/LibraryFiles.swift" <<'PY'
from pathlib import Path
import sys
source = Path(sys.argv[1])
text = source.read_text()
for before, after in [
    ('guard known == owner else', 'guard !known.isEmpty else'),
    ('guard !owner.isEmpty, state.pending == nil else', 'guard !owner.isEmpty else'),
    ('key = String(parts[1])', 'key = "legacy"'),
]:
    assert text.count(before) == 1
    text = text.replace(before, after)
source.write_text(text)
PY
log="$RUNNER_TEMP/library-negative.log"
if xcodebuild test -project "$work/App/App.xcodeproj" -scheme AppTests \
    -destination 'platform=macOS' -derivedDataPath "$work/faults" \
    -only-testing:AppTests/LibraryFilesTests > "$log" 2>&1; then
  echo 'Faults were not caught' >&2
  exit 1
fi
for test in InterruptedCopy InterruptedLogout BackgroundLabels; do
  if ! grep -E "Test Case .*LibraryFilesTests.*test${test}.* failed" "$log"; then
    echo "Missing expected XCTest failure: test${test}" >&2
    tail -60 "$log" >&2
    exit 1
  fi
done
