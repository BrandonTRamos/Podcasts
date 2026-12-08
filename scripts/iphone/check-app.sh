#!/usr/bin/env bash
# Checks a built App.app, on macOS: that it is TinCan, for iPhone only, from
# iOS 27, with the icon, background audio and the web code, and no service worker,
# simulator-only Swift or plain http.
#
#   scripts/iphone/check-app.sh path/to/App.app
set -euo pipefail

app=$1
failed=0

# same WHAT EXPECTED ACTUAL
same() {
  if [[ "$2" == "$3" ]]; then
    echo "ok: $1 is $3"
  else
    echo "::error::$1 should be '$2' but is '$3'"
    failed=1
  fi
}
info() { plutil -extract "$1" raw -o - "$app/Info.plist" 2>/dev/null || echo none; }
# Whether Info.plist has the key $1, of any type.
key() { plutil -extract "$1" json -o /dev/null "$app/Info.plist" 2>/dev/null && echo present || echo absent; }
has() { [[ -e "$app/$1" ]] && echo present || echo absent; }
# Whether the app's code holds the text $1.
holds() { grep -qaF "$1" "$app/$(info CFBundleExecutable)" && echo present || echo absent; }

same 'the name' TinCan "$(info CFBundleDisplayName)"
same 'the bundle ID' com.brandontramos.tincan "$(info CFBundleIdentifier)"
same 'the minimum iOS' 27.0 "$(info MinimumOSVersion)"
same 'the number of device families' 1 "$(info UIDeviceFamily)"
same 'the device family (1 is iPhone)' 1 "$(info UIDeviceFamily.0)"
same 'the icon' AppIcon "$(info CFBundleIcons.CFBundlePrimaryIcon.CFBundleIconName)"
same 'the compiled icons' present "$(has Assets.car)"
same 'the page' present "$(has public/index.html)"
same 'the shell configuration' present "$(has capacitor.config.json)"
same 'the service worker' absent "$(has public/sw.js)"
same 'the web app manifest' absent "$(has public/manifest.webmanifest)"
same 'the first background mode' audio "$(info UIBackgroundModes.0)"
# SimulatorLaunch.swift, which can wipe the app, is compiled only for a simulator.
# This is its launch setting's name. simulator-tests.sh checks that a simulator's build holds it.
same 'the simulator-only Swift' absent "$(holds TINCAN_FRESH_START)"
# No exception to App Transport Security, so no plain http. The simulator tests'
# job adds one to its own checkout, for the runner's audio server: simulator-tests.sh
# checks that its build has it.
same 'the exceptions to App Transport Security' absent "$(key NSAppTransportSecurity)"
exit "$failed"
