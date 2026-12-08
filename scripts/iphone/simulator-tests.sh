#!/usr/bin/env bash
# Runs the UI tests (ios/App/AppUITests) in an iOS 27 simulator, on macOS, with
# the simulator's web code already synced into ios/. Signed ad hoc, which
# needs no secret: unsigned, the app can't use the simulator's keychain. A test that fails is run once more; one that then passes passes, and
# is named as flaky. See docs/iphone/simulator.md.
#
#   scripts/iphone/simulator-tests.sh WORK
#
# Leaves what a failure needs in WORK/results: the result bundle, with its
# screenshots, the app's data folder from the simulator, which holds the native
# log's file, and the log of the server on the runner.
set -euo pipefail

work=$1
results=$work/results
mkdir -p "$results" "$work/server"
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

# Any small server, which the flows hand to the app as the audio server's address,
# until ticket 05 starts the audio server. The simulator shares the runner's
# network, so 127.0.0.1 is the runner, in the tests and the app.
echo 'hello from the runner' >"$work/server/hello.txt"
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$work/server" >"$results/server.log" 2>&1 &
server=$!
trap 'kill "$server"' EXIT

echo '=== Build for testing'
# Ad hoc ("Sign to Run Locally"), with no team or profile. Unsigned, the app has
# no entitlements, and the keychain refuses it (-34018, errSecMissingEntitlement).
time xcodebuild build-for-testing -quiet "${project[@]}" -destination "id=$device" \
  CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER=

# The phone's build must not have the Swift that wipes the app (check-app.sh), so
# that check is only worth anything if a simulator's build does.
grep -qaF TINCAN_FRESH_START "$work/build/Build/Products/Release-iphonesimulator/App.app/App" ||
  { echo "::error::The simulator's build has no SimulatorLaunch.swift"; exit 1; }

echo '=== The simulator'
time xcrun simctl bootstatus "$device" -b >/dev/null

echo '=== Test'
status=0
time TEST_RUNNER_TINCAN_SERVER=http://127.0.0.1:8765 xcodebuild test-without-building "${project[@]}" \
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
