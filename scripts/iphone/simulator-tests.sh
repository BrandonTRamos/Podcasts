#!/usr/bin/env bash
# Runs the UI tests (ios/App/AppUITests) in an iOS 27 simulator, on macOS, with
# the simulator's web code already synced into ios/. Signed ad hoc, which
# needs no secret: unsigned, the app can't use the simulator's keychain. A test that fails is run once more; one that then passes passes, and
# is named as flaky. See docs/iphone/simulator.md.
#
#   scripts/iphone/simulator-tests.sh WORK
#
# Makes tones, and serves them from the runner's audio server
# (scripts/iphone/audioServer.ts), which needs Node. Leaves what a failure needs
# in WORK/results: the result bundle, with its screenshots, the app's data folder
# from the simulator, which holds the native log's file, and the audio server's
# record of what was asked of it, and its log.
set -euo pipefail

work=$1
results=$work/results
mkdir -p "$results" "$work/audio"
project=(-project ios/App/App.xcodeproj -scheme AppUITests -configuration Release -derivedDataPath "$work/build")
app_id=com.brandontramos.tincan
TIMEFORMAT='took %0R s'

# Any iPhone with iOS 27 but the iPhone Duo, the only one that 27.1 has on this image.
read -r device name < <(xcrun simctl list devices available -j | python3 -c '
import json, sys
runtimes = json.load(sys.stdin)["devices"]
found = sorted((runtime, d["name"], d["udid"]) for runtime in runtimes if ".iOS-27-" in runtime
               for d in runtimes[runtime] if d["name"].startswith("iPhone") and "Duo" not in d["name"])
if not found: sys.exit("No iOS 27 simulator but the iPhone Duo")
runtime, name, udid = found[0]
print(udid, runtime.rsplit(".", 1)[-1], name)')
echo "Simulator: $name ($device)"
# It starts while the app builds.
xcrun simctl boot "$device"

echo '=== The audio'
# Tones, made here, so no third party's audio: a sine wave, in AAC, as many
# podcasts are. The library "tones" (src/test/standInBackend.ts) names each file,
# and how long it is.
for tone in 60:330 10:440 5:550; do
  seconds=${tone%:*} pitch=${tone#*:}
  python3 - "$work/tone.wav" "$seconds" "$pitch" <<'PY'
import array, math, sys, wave
path, seconds, pitch = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
rate = 22050
samples = array.array('h', (int(9000 * math.sin(2 * math.pi * pitch * i / rate)) for i in range(rate * seconds)))
with wave.open(path, 'wb') as out:
    out.setnchannels(1); out.setsampwidth(2); out.setframerate(rate); out.writeframes(samples.tobytes())
PY
  afconvert -f m4af -d aac "$work/tone.wav" "$work/audio/tone-${seconds}s.m4a"
done
ls -l "$work/audio"

# The audio server, on the runner. The simulator shares the runner's network, so
# 127.0.0.1 is the runner, in the tests and the app. Ended, it writes its record.
node scripts/iphone/audioServer.ts "$work/audio" "$results/audio-server-record.json" >"$results/audio-server.log" 2>&1 &
server=$!
trap 'kill -TERM "$server" && wait "$server"' EXIT
address=
for _ in $(seq 50); do
  address=$(sed -n 's/^audio server listening on //p' "$results/audio-server.log")
  [[ -n $address ]] && break
  sleep 0.2
done
[[ -n $address ]] || { echo "::error::The audio server didn't start"; cat "$results/audio-server.log"; exit 1; }
curl -fsS -o /dev/null -r 0-99 "$address/tone-60s.m4a"
echo "Audio server: $address"

# The app may ask for it over plain http, in this checkout's build alone: it is
# on the runner's own address (docs/iphone/simulator.md). check-app.sh checks that
# no other build allows plain http.
plutil -insert NSAppTransportSecurity -json \
  '{"NSAllowsLocalNetworking":true,"NSExceptionDomains":{"127.0.0.1":{"NSExceptionAllowsInsecureHTTPLoads":true}}}' \
  ios/App/App/Info.plist

echo '=== Build for testing'
# Ad hoc ("Sign to Run Locally"), with no team or profile. Unsigned, the app has
# no entitlements, and the keychain refuses it (-34018, errSecMissingEntitlement).
time xcodebuild build-for-testing -quiet "${project[@]}" -destination "id=$device" \
  CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER=

# The phone's build must not have the Swift that wipes the app (check-app.sh), so
# that check is only worth anything if a simulator's build does.
built=$work/build/Build/Products/Release-iphonesimulator/App.app
grep -qaF TINCAN_FRESH_START "$built/App" ||
  { echo "::error::The simulator's build has no SimulatorLaunch.swift"; exit 1; }
# Nor is check-app.sh's check that no build allows plain http worth anything, unless this one does.
[[ $(plutil -extract NSAppTransportSecurity.NSAllowsLocalNetworking raw -o - "$built/Info.plist") == true ]] ||
  { echo "::error::The simulator's build doesn't allow plain http to the audio server"; exit 1; }

echo '=== The simulator'
time xcrun simctl bootstatus "$device" -b >/dev/null

echo '=== Test'
status=0
time TEST_RUNNER_TINCAN_SERVER=$address xcodebuild test-without-building "${project[@]}" \
  -destination "id=$device" -parallel-testing-enabled NO \
  -retry-tests-on-failure -test-iterations 2 \
  -resultBundlePath "$results/tests.xcresult" || status=$?

data=$(xcrun simctl get_app_container "$device" "$app_id" data 2>/dev/null) && cp -R "$data" "$results/app-data" || echo 'The app has no data folder in the simulator'

# What ran, from the result bundle: xcodebuild also passes when no test ran.
xcrun xcresulttool get test-results tests --path "$results/tests.xcresult" >"$work/tests.json"
python3 - "$work/tests.json" "$status" <<'PY' | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
import json, sys

tree, passed = json.load(open(sys.argv[1])), sys.argv[2] == "0"
cases = []
def walk(node):
    if node.get("nodeType") == "Test Case": cases.append(node)
    else: [walk(child) for child in node.get("children", [])]
[walk(node) for node in tree.get("testNodes", [])]

def failed_once(node):
    return any(c.get("result") == "Failed" or c.get("nodeType") == "Failure Message" or failed_once(c) for c in node.get("children", []))
name = lambda case: case.get("nodeIdentifier") or case["name"]

ran = [c for c in cases if c.get("result") != "Skipped"]
# A run that passed has no failed test: one that failed at first passed the second time.
failed = [] if passed else [c for c in ran if c.get("result") == "Failed"]
flaky = [c for c in ran if c not in failed and (c.get("result") == "Failed" or failed_once(c))]
print(f"### UI tests in the simulator\n\n{len(ran)} ran: {len(ran) - len(failed)} passed, {len(failed)} failed.")
if flaky:
    print("\n**Flaky**: failed, then passed when run again. Fix it, or say why not:\n")
    print("\n".join(f"- `{name(c)}`" for c in flaky))
if failed:
    print("\n**Failed**, twice:\n")
    print("\n".join(f"- `{name(c)}`" for c in failed))
if not ran:
    sys.exit("No UI test ran")
PY
exit "$status"
