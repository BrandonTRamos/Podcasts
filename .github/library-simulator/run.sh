#!/usr/bin/env bash
set -euo pipefail
here=.github/library-simulator
work=$(mktemp -d "$RUNNER_TEMP/library.XXXXXX")
trap 'if [[ -n ${device:-} ]]; then xcrun simctl delete "$device"; fi; rm -rf "$work"' EXIT
# Never modify the web artifact used by the unsigned device build or release.
cp -R ios/App "$work/App"
app="$work/App/App"
rm -rf "$app/public"
cp -R "$RUNNER_TEMP/library-page" "$app/public"
python3 "$here/fixture.py" isolate "$app"
xcrun simctl list -j > "$work/runtime.json"
read -r runtime model < <(python3 "$here/fixture.py" runtime "$work/runtime.json")
echo "Simulator: $runtime $model"
device=$(xcrun simctl create "Library-$GITHUB_RUN_ID" "$model" "$runtime")
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b >/dev/null
xcodebuild build -quiet -project "$work/App/App.xcodeproj" -scheme App -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/build" CODE_SIGNING_ALLOWED=NO
bundle="$work/build/Build/Products/Release-iphonesimulator/App.app"
id=$(plutil -extract CFBundleIdentifier raw "$bundle/Info.plist")
for round in {1..10}; do
  echo "Library journey $round"
  xcrun simctl install "$device" "$bundle"
  data=$(xcrun simctl get_app_container "$device" "$id" data)
  python3 "$here/fixture.py" seed "$data"
  for expected in upgrade-3 switch-4 offline; do
    xcrun simctl launch "$device" "$id" >/dev/null
    python3 "$here/fixture.py" await "$data" "$expected"
    xcrun simctl terminate "$device" "$id"
  done
  xcrun simctl uninstall "$device" "$id"
done
