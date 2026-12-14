#!/usr/bin/env bash
set -euo pipefail
here=.github/library-simulator
work=$(mktemp -d "$RUNNER_TEMP/library.XXXXXX")
# Report a stalled simulator operation before the runner discards the entire job log.
bounded() {
  python3 - "$@" <<'PYTHON'
import subprocess, sys
seconds, *command = sys.argv[1:]
try:
    result = subprocess.run(command, timeout=int(seconds))
except subprocess.TimeoutExpired:
    sys.exit(f'Timeout running {command[0]} after {seconds} seconds')
sys.exit(result.returncode)
PYTHON
}
simctl() {
  echo "Simulator: $1" >&2
  local seconds=90
  if [[ $1 == bootstatus ]]; then seconds=300; fi
  bounded "$seconds" xcrun simctl "$@"
}
trap 'rm -rf "$work"; if [[ -n ${device:-} ]]; then simctl delete "$device"; fi' EXIT
# Never modify the web artifact used by the unsigned device build or release.
cp -R ios/App "$work/App"
cp ios/debug.xcconfig "$work/"
app="$work/App/App"
rm -rf "$app/public"
cp -R "$RUNNER_TEMP/library-page" "$app/public"
python3 "$here/fixture.py" isolate "$app"
echo "Building the unsigned simulator bundle"
bounded 600 xcodebuild build -quiet -project "$work/App/App.xcodeproj" -scheme App -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/build" CODE_SIGNING_ALLOWED=NO
bundle="$work/build/Build/Products/Release-iphonesimulator/App.app"
id=$(plutil -extract CFBundleIdentifier raw "$bundle/Info.plist")
simctl list -j > "$work/runtime.json"
read -r runtime model < <(python3 "$here/fixture.py" runtime "$work/runtime.json")
echo "Simulator: $runtime $model"
device=$(simctl create "Library-$GITHUB_RUN_ID" "$model" "$runtime")
simctl bootstatus "$device" -b
for round in {1..10}; do
  echo "Library journey $round"
  simctl install "$device" "$bundle"
  data=$(simctl get_app_container "$device" "$id" data)
  python3 "$here/fixture.py" seed "$data"
  for expected in upgrade-3 switch-4 offline; do
    simctl launch "$device" "$id" >/dev/null
    python3 "$here/fixture.py" await "$data" "$expected"
    simctl terminate "$device" "$id"
  done
  simctl uninstall "$device" "$id"
done
