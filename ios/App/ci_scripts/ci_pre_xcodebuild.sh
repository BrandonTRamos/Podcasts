#!/bin/bash
set -euo pipefail
case "${TINCAN_MODE:?}:${CI_XCODEBUILD_ACTION:?}" in
  checks:build-for-testing)
    # Public PR code runs only in this credential-free workflow. Build the merged checkout.
    cd "${CI_PRIMARY_REPOSITORY_PATH:?}"
    brew install node@24
    export PATH="$(brew --prefix node@24)/bin:$PATH"
    npm ci
    npm run sync:iphone
    git diff --exit-code -- ios
    work=$(mktemp -d)
    xcodebuild build -quiet -project ios/App/App.xcodeproj -scheme App -configuration Release \
      -destination generic/platform=iOS -derivedDataPath "$work" CODE_SIGNING_ALLOWED=NO
    scripts/iphone/check-app.sh "$work/Build/Products/Release-iphoneos/App.app"
    ;;
  checks:test-without-building) ;;
  release:archive)
    cd "${CI_PRIMARY_REPOSITORY_PATH:?}"
    test -s ios/App/App/public/index.html
    plutil -extract TinCanRelease raw -o - ios/App/App/Info.plist >/dev/null
    ;;
  *) exit 1 ;;
esac
