#!/usr/bin/env bash
set -euo pipefail
here=.github/temporary-simulator
work=$(mktemp -d "$RUNNER_TEMP/handover.XXXXXX")
device=
trap 'status=$?; if [[ $status != 0 ]]; then echo "::error::Simulator handover failed (exit $status)"; fi; rm -f "$work/"*.key; if [[ -n "$device" ]]; then xcrun simctl shutdown "$device" >/dev/null 2>&1 || true; fi' EXIT
echo "Simulator handover at $REVISION on $BASE"
xcodebuild -version
bash "$here/tls.sh" "$work"
python3 - "$work/tone.wav" <<'PY'
import math, struct, sys, wave
with wave.open(sys.argv[1], "wb") as stream:
    stream.setnchannels(1)
    stream.setsampwidth(2)
    stream.setframerate(22050)
    second = b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * 330 * i / 22050))) for i in range(22050))
    stream.writeframes(second * 120)
PY
afconvert -f m4af -d aac "$work/tone.wav" "$work/tone.m4a"
sips -Z 64 -s format jpeg ios/App/App/Assets.xcassets/AppIcon.appiconset/*.png --out "$work/cover.jpg" >/dev/null

# Only this job supplies the two UIAlertController answers. Real native HTTPS,
# Keychain, catalog, player, download, sign-out and account bindings throughout.
python3 -B "$here/inputs.py" ios/App/App/BooksPlugin.swift
app="$work/build/Build/Products/Release-iphonesimulator/App.app"
build_simulator() {
  xcodebuild build -quiet -project ios/App/App.xcodeproj -scheme App -configuration Release \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/build" \
    ARCHS="$(uname -m)" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- \
    DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= CODE_SIGNING_ALLOWED="$1"
}

# Compare the old build setting without installing or launching that product.
# Simulator entitlements are linked into the executable, not the host signature.
build_simulator NO
unsigned=$(python3 -B "$here/entitlements.py" "$app/App" unsigned)
build_simulator YES
codesign --verify "$app"
if ! codesign -dvv "$app" 2>&1 | grep -Fx 'Signature=adhoc'; then
  echo "::error::Expected simulator-local ad hoc signature"
  exit 1
fi
echo "$unsigned"
python3 -B "$here/entitlements.py" "$app/App" adhoc
bundle=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
test "$bundle" = com.brandontramos.tincan
echo "TinCan $(plutil -extract CFBundleShortVersionString raw "$app/Info.plist") build $(plutil -extract CFBundleVersion raw "$app/Info.plist")"
grep -qrF A-shelf-cover "$app/public/assets"
xcrun simctl list devices available -j >"$work/devices.json"
device=$(python3 - "$work/devices.json" <<'PY'
import json, sys
devices = json.load(open(sys.argv[1]))["devices"]
phones = sorted((runtime, d["name"], d["udid"]) for runtime in devices if "iOS-27" in runtime
                for d in devices[runtime] if d["name"].startswith("iPhone") and "Duo" not in d["name"])
if not phones:
    raise SystemExit("No iOS 27 iPhone simulator installed")
runtime, model, device = phones[0]
print(f"Booting {model} / {runtime}", file=sys.stderr)
print(device)
PY
)
xcrun simctl bootstatus "$device" -b >"$work/boot.log"
xcrun simctl keychain "$device" add-root-cert "$work/root.cer"
xcrun simctl install "$device" "$app"
data=$(xcrun simctl get_app_container "$device" "$bundle" data)
python3 -Bu "$here/drive.py" "$work" "$device" "$bundle" "$data"
