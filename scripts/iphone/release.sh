#!/usr/bin/env bash
# Signs the iPhone app and uploads it to TestFlight, on a macOS runner. Run by
# .github/workflows/iphone-release.yml, one command per step, so that each step
# is given only the secrets it uses. In order:
#
#   certificate      CERTIFICATE_P12 (base64), CERTIFICATE_PASSWORD
#   profile          PROVISIONING_PROFILE (base64)
#   archive          BUILD_NUMBER
#   upload           API_KEY (the .p8's text), API_KEY_ID, API_ISSUER_ID
#                    Optional on main: LISTENER_FIRST_RUN
#   clean            always, last on macOS
#   distribute       separate Linux job, upload outputs, API credentials and listener group
#
# The repo is public, and so are its logs: everything that names the Apple
# account is masked before anything can print it.
set -euo pipefail
umask 077

cd "$(dirname "$0")/../.."
BUNDLE_ID=com.brandontramos.tincan
WORK="${RUNNER_TEMP:?run this on a GitHub Actions runner}/iphone-release"
KEYCHAIN="$WORK/signing.keychain-db"
PROFILES="${HOME:?}/Library/Developer/Xcode/UserData/Provisioning Profiles"

mask() { if [[ -n "$1" ]]; then echo "::add-mask::$1"; fi; }
fail() { echo "::error::$1"; exit 1; }
need() { for name in "$@"; do [[ -n "${!name:-}" ]] || fail "$name is empty: is it set in the iphone-release environment?"; done; }
from_profile() { plutil -extract "$1" raw -o - "$WORK/profile.plist"; }

certificate() {
  need CERTIFICATE_P12 CERTIFICATE_PASSWORD
  mkdir -p "$WORK"
  printf '%s' "$CERTIFICATE_P12" | base64 --decode > "$WORK/certificate.p12"
  # With any other password, unlocking fails on the macOS 27 image
  # (https://github.com/actions/runner-images/issues/14837). The keychain lasts
  # as long as the job, on a machine used for nothing else.
  security create-keychain -p '' "$KEYCHAIN"
  security set-keychain-settings -lut 3600 "$KEYCHAIN"
  security unlock-keychain -p '' "$KEYCHAIN"
  security import "$WORK/certificate.p12" -k "$KEYCHAIN" -f pkcs12 -P "$CERTIFICATE_PASSWORD" -T /usr/bin/codesign > /dev/null
  rm -f "${WORK:?}/certificate.p12"
  # Lets codesign use the key without a dialog nobody is there to answer.
  security set-key-partition-list -S apple-tool:,apple: -s -k '' "$KEYCHAIN" > /dev/null
  # Searched as well as the runner's own keychains, which hold Apple's certificates.
  local others=() line
  while IFS= read -r line; do
    line=${line#*\"}
    others+=("${line%\"*}")
  done < <(security list-keychains -d user)
  security list-keychains -d user -s "$KEYCHAIN" "${others[@]}"

  local identities name
  identities=$(security find-identity -p codesigning "$KEYCHAIN")
  name=$(sed -n 's/.*"\(.*\)".*/\1/p' <<< "$identities" | head -n 1)
  [[ -n "$name" ]] || fail 'The certificate came without its private key'
  mask "$name"
  mask "$(sed -n 's/.*) \([0-9A-F]\{40\}\) ".*/\1/p' <<< "$identities" | head -n 1)"

  local pem="$WORK/certificate.pem"
  security find-certificate -c "$name" -p "$KEYCHAIN" > "$pem"
  openssl x509 -in "$pem" -noout -checkend 0 > /dev/null || fail 'The signing certificate has expired: see "Renewing" in the README'
  openssl x509 -in "$pem" -noout -checkend $((30 * 24 * 3600)) > /dev/null ||
    echo '::warning::The signing certificate expires within 30 days: see "Renewing" in the README'
  echo 'The signing certificate is ready.'
}

profile() {
  need PROVISIONING_PROFILE
  mkdir -p "$WORK" "$PROFILES"
  printf '%s' "$PROVISIONING_PROFILE" | base64 --decode > "$WORK/app.mobileprovision"
  security cms -D -i "$WORK/app.mobileprovision" -o "$WORK/profile.plist"
  local uuid team
  uuid=$(from_profile UUID)
  team=$(from_profile TeamIdentifier.0)
  mask "$uuid"
  mask "$team"
  mask "$(from_profile Name)"
  mask "$(from_profile TeamName)"
  [[ "$(from_profile Entitlements.application-identifier)" == "$team.$BUNDLE_ID" ]] || fail "The provisioning profile is not for $BUNDLE_ID"
  [[ "$(from_profile ExpirationDate)" > "$(date -u +%Y-%m-%dT%H:%M:%SZ)" ]] || fail 'The provisioning profile has expired: see "Renewing" in the README'
  cp "$WORK/app.mobileprovision" "$PROFILES/$uuid.mobileprovision"
  echo 'The provisioning profile is ready.'
}

archive() {
  need BUILD_NUMBER
  local uuid team
  uuid=$(from_profile UUID)
  team=$(from_profile TeamIdentifier.0)
  # The App target alone reads the TINCAN_ settings. Xcode's own names for them,
  # given here, would reach the Swift packages too, which can't have a profile.
  xcodebuild archive -quiet \
    -project ios/App/App.xcodeproj -scheme App -configuration Release \
    -destination generic/platform=iOS \
    -derivedDataPath "$WORK/build" -archivePath "$WORK/App.xcarchive" \
    CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
    TINCAN_TEAM_ID="$team" TINCAN_PROVISIONING_PROFILE="$uuid"

  cat > "$WORK/ExportOptions.plist" << PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>teamID</key><string>$team</string>
  <key>provisioningProfiles</key>
  <dict><key>$BUNDLE_ID</key><string>$uuid</string></dict>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST
  xcodebuild -exportArchive -quiet -archivePath "$WORK/App.xcarchive" \
    -exportOptionsPlist "$WORK/ExportOptions.plist" -exportPath "$WORK/export"
  scripts/iphone/check-app.sh "$WORK/App.xcarchive/Products/Applications/App.app"
  echo "Signed build $BUILD_NUMBER."
}

cancel_upload() {
  cancelled=$1
  if [[ -n "$supervisor" ]]; then kill -TERM "$supervisor" || :; fi
}

upload() {
  need API_KEY API_KEY_ID API_ISSUER_ID
  local key="$WORK/AuthKey_$API_KEY_ID.p8"
  printf '%s\n' "$API_KEY" > "$key" || fail 'Could not prepare the upload key.'
  unset API_KEY
  # Bash defers traps during a foreground command. Wait explicitly so even a
  # signal sent only to this shell reaches the supervisor and its upload group.
  local supervisor='' cancelled=0 status=0
  trap 'cancel_upload 130' INT
  trap 'cancel_upload 143' TERM
  trap 'cancel_upload 129' HUP
  # The options are those `xcrun altool --help` lists in Xcode 27.1.
  python3 -I -B -S scripts/iphone/upload.py xcrun altool --upload-app -f "$WORK/export/App.ipa" \
    --api-key "$API_KEY_ID" --api-issuer "$API_ISSUER_ID" --p8-file-path "$key" &
  supervisor=$!
  if (( cancelled )); then kill -TERM "$supervisor" || :; fi
  wait "$supervisor" || status=$?
  if (( cancelled )); then
    trap '' INT TERM HUP
    wait "$supervisor" || :
    return "$cancelled"
  fi
  trap - INT TERM HUP
  (( status == 0 )) || return "$status"
  eligible || return 0
  local info="$WORK/App.xcarchive/Products/Applications/App.app/Info.plist"
  local number version
  number=$(plutil -extract CFBundleVersion raw -o - "$info")
  version=$(plutil -extract CFBundleShortVersionString raw -o - "$info")
  [[ "$number" == "${BUILD_PREFIX:-}$GITHUB_RUN_NUMBER.$GITHUB_RUN_ATTEMPT" ]] || fail 'Unexpected archive build number'
  [[ "$version" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || fail 'Unexpected archive version'
  printf 'number=%s\nversion=%s\n' "$number" "$version" >> "$GITHUB_OUTPUT"
} 2>/dev/null # Shell and tool errors can include private paths and arguments.

# Check both at upload and on every distribution attempt. Never opt in an old
# upload, even if the threshold changes between jobs.
eligible() {
  [[ "$GITHUB_REF" == refs/heads/main && -n "${LISTENER_FIRST_RUN:-}" ]] || return 1
  case "$GITHUB_EVENT_NAME" in push | schedule | workflow_dispatch) ;; *) return 1 ;; esac
  [[ "$LISTENER_FIRST_RUN" =~ ^[1-9][0-9]{0,14}$ ]] || fail 'Invalid listener release threshold'
  (( GITHUB_RUN_NUMBER >= LISTENER_FIRST_RUN ))
}

distribute() {
  eligible || { echo 'Listener distribution disabled for this run.'; return 0; }
  need UPLOADED_VERSION UPLOADED_NUMBER API_KEY API_KEY_ID API_ISSUER_ID LISTENER_GROUP_ID
  local source="$UPLOADED_NUMBER"
  if [[ -n "${CLOUD_SOURCE:-}" ]]; then
    [[ -z "${BUILD_PREFIX:-}" && "$UPLOADED_NUMBER" =~ ^[1-9][0-9]*$ ]] || fail 'Unexpected Apple build number'
    source="$CLOUD_SOURCE"
  elif [[ -n "${BUILD_PREFIX:-}" ]]; then
    [[ "$BUILD_PREFIX" =~ ^[1-9][0-9]{0,3}\.$ && "$source" == "$BUILD_PREFIX"* ]] || fail 'Unexpected fallback prefix'
    source=${source#"$BUILD_PREFIX"}
  fi
  [[ "$UPLOADED_VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ &&
     "$source" =~ ^([1-9][0-9]*)\.([1-9][0-9]*)$ &&
     "${BASH_REMATCH[1]}" == "$GITHUB_RUN_NUMBER" &&
     "${BASH_REMATCH[2]}" -le "$GITHUB_RUN_ATTEMPT" ]] || fail 'Unexpected uploaded build details'
  exec node scripts/iphone/distribute.ts "$BUNDLE_ID" "$UPLOADED_VERSION" "$UPLOADED_NUMBER"
}

clean() {
  local uuid=''
  if [[ -f "$WORK/profile.plist" ]]; then uuid=$(from_profile UUID) || uuid=''; fi
  if [[ -n "$uuid" ]]; then rm -f "${PROFILES:?}/${uuid:?}.mobileprovision"; fi
  if [[ -f "$KEYCHAIN" ]]; then security delete-keychain "$KEYCHAIN"; fi
  rm -rf "${RUNNER_TEMP:?}/iphone-release"
}

case "${1:-}" in
  certificate | profile | archive | upload | clean | distribute) "$1" ;;
  *) fail "Unknown command: '${1:-}'" ;;
esac
