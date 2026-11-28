#!/usr/bin/env bash
# TEMPORARY. Builds the app for a simulator and tries native audio in it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$RUNNER_TEMP/simulator
shots=$work/shots
mkdir -p "$work/audio" "$shots"

# A tone, made here: no third party's audio.
python3 - "$work/tone.wav" <<'P'
import math, struct, sys, wave
w = wave.open(sys.argv[1], 'wb')
w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050)
w.writeframes(b''.join(struct.pack('<h', int(9000 * math.sin(2 * math.pi * 330 * i / 22050))) for i in range(22050 * 120)))
P
afconvert -f m4af -d aac "$work/tone.wav" "$work/audio/first.m4a"
cp "$work/audio/first.m4a" "$work/audio/second.m4a"
python3 "$here/server.py" "$work/audio" >"$work/server.log" 2>&1 &

# For this build alone: the local server has no https, and the script presses the buttons.
plutil -insert NSAppTransportSecurity -json '{"NSAllowsArbitraryLoads":true}' ios/App/App/Info.plist
cp "$here/autopilot.js" ios/App/App/public/autopilot.js
sed -i '' 's#</body>#<script src="/autopilot.js"></script></body>#' ios/App/App/public/index.html
grep -c autopilot ios/App/App/public/index.html

time xcodebuild build -quiet -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/build" CODE_SIGNING_ALLOWED=NO
app=$work/build/Build/Products/Release-iphonesimulator/App.app

xcrun simctl list devices available | sed -n '1,40p'
device=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
found = [(runtime, d["udid"], d["name"]) for runtime in devices if "iOS-27" in runtime for d in devices[runtime]
         if d["name"].startswith("iPhone") and "Duo" not in d["name"]]
print(sorted(found)[0][1])')
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b >/dev/null
open -a Simulator --args -CurrentDeviceUDID "$device" || true
xcrun simctl install "$device" "$app"
id=com.brandontramos.tincan
xcrun simctl launch "$device" "$id"
data=$(xcrun simctl get_app_container "$device" "$id" data)
records="$data/Library/Application Support/audio-records.jsonl"

# wait_for SECONDS PATTERN: until the native records hold it.
wait_for() {
  for _ in $(seq "$1"); do
    if grep -Eq "$2" "$records" 2>/dev/null; then echo "seen: $2"; return; fi
    sleep 1
  done
  echo "::error::Not seen in the native records: $2"
  xcrun simctl io "$device" screenshot "$shots/failed.png" || true
  cat "$records" || true
  tail -20 "$work/server.log"
  exit 1
}

wait_for 120 '"label":"An hour locked"'
wait_for 60 '"status":"playing"'
sleep 4
xcrun simctl io "$device" screenshot "$shots/1-playing.png"
# Another app in front puts TinCan in the background. This does not lock the phone.
xcrun simctl launch "$device" com.apple.Preferences
wait_for 60 '"ended":"first"'
sleep 45
xcrun simctl io "$device" screenshot "$shots/2-in-background.png"
# Best effort: lock the simulator, for a picture of the lock screen.
osascript -e 'tell application "Simulator" to activate' -e 'delay 2' \
  -e 'tell application "System Events" to keystroke "l" using command down' || true
sleep 12
xcrun simctl io "$device" screenshot "$shots/3-locked.png" || true
osascript -e 'tell application "System Events" to keystroke "h" using {command down, shift down}' || true
sleep 3
xcrun simctl launch "$device" "$id"
wait_for 60 '"label":"Stored file"'
sleep 10
xcrun simctl io "$device" screenshot "$shots/4-stored.png"
wait_for 60 '"label":"Play and lock at once"'
sleep 25
echo "=== The app is ended now: $(date -u +%T)"
xcrun simctl terminate "$device" "$id"
sleep 3
xcrun simctl launch "$device" "$id"
sleep 20
xcrun simctl io "$device" screenshot "$shots/5-results.png"
echo "=== Copied by the screen's own button"
xcrun simctl pbpaste "$device"
echo
echo "=== The native records' file"
cat "$records"
echo "=== Its folder"
ls -laR "$data/Library/Application Support" | head -40
