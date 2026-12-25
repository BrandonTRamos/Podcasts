#!/bin/bash
set -euo pipefail
[[ "${CI_XCODEBUILD_EXIT_CODE:?}" == 0 ]]
case "${TINCAN_MODE:?}:${CI_XCODEBUILD_ACTION:?}" in
  checks:build-for-testing) ;;
  checks:test-without-building)
    # A successful xcodebuild can still mean no tests ran.
    xcrun xcresulttool get test-results summary --path "${CI_RESULT_BUNDLE_PATH:?}" |
      python3 -c '
import json, sys
summary = json.load(sys.stdin)
passed, failed = summary["passedTests"], summary["failedTests"]
print(f"Swift tests passed: {passed}, failed: {failed}")
sys.exit(0 if passed > 0 and failed == 0 else 1)'
    ;;
  release:archive)
    cd "${CI_PRIMARY_REPOSITORY_PATH:?}"
    app="${CI_ARCHIVE_PATH:?}/Products/Applications/App.app"
    scripts/iphone/check-app.sh "$app"
    # Make sure the archived resources match the verified Linux artifact.
    diff -rq ios/App/App/public "$app/public"
    cmp -s ios/App/App/capacitor.config.json "$app/capacitor.config.json"
    cmp -s ios/App/App/config.xml "$app/config.xml"
    echo "Verified archived web bundle and Capacitor configuration."
    expected=$(plutil -extract TinCanRelease raw -o - ios/App/App/Info.plist)
    [[ "$(plutil -extract TinCanRelease raw -o - "$app/Info.plist")" == "$expected" ]]
    ;;
  *) exit 1 ;;
esac
