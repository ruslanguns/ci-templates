#!/usr/bin/env bash
# Run only on a trusted Mac with Xcode signing set up for the existing app.
set -euo pipefail
mode=${1:?Use export or submit}
zip=$2 version=$3
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $zip == /* && -f $zip ]]
[[ $APPLE_TEAM_ID =~ ^[A-Z0-9]{10}$ && $SAFARI_BUNDLE_ID =~ ^[A-Za-z0-9.-]+$ ]]
case "$mode" in
  export) [[ $# == 4 && $4 == /* && ! -e $4 && ! -L $4 ]]; output=$4 ;;
  submit)
    [[ $# == 4 && $CONFIRM_VERSION == "$version" && ( -d $4 || -s $4 ) && -s $ASC_KEY_PATH ]]
    notes=$4
    command -v fastlane >/dev/null
    ;;
  *) exit 1 ;;
esac
umask 077
here=$(cd "$(dirname "$0")" && pwd)
# The archive may be a local release candidate without a GitHub tag yet.
(cd "$(dirname "$zip")" && python3 "$here/../webextension/verify.py" --version "$version" \
  --max-mib 4 --packages "$(node -p 'JSON.stringify({safari:{file:process.argv[1],settings:"safari"}})' "$(basename "$zip")")")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
ditto -x -k "$zip" extension
name=${SAFARI_APP_NAME:?Set the macOS app name}
tool=safari-web-extension-packager
if ! xcrun --find "$tool" >/dev/null 2>&1; then tool=safari-web-extension-converter; fi
xcrun "$tool" "$PWD/extension" --project-location "$PWD/native" \
  --app-name "$name" --bundle-identifier "$SAFARI_BUNDLE_ID" \
  --macos-only --swift --copy-resources --no-open --no-prompt
if [[ ${SAFARI_USE_EXTENSION_ICON:-} == true ]]; then
  catalog=$(find native -type d -name AppIcon.appiconset -print)
  [[ -d $catalog ]]
  node "$here/safari-icon.mjs" "$PWD/extension" "$catalog"
fi
project=$(find native -name '*.xcodeproj' -print -quit)
test -n "$project"
case "${SAFARI_XCODE_AUTH:-account}" in
  account) build=(xcodebuild) ;;
  api) build=(node "$here/safari-xcode.mjs") ;;
  *) echo 'Choose account or api for Safari signing.' >&2; exit 1 ;;
esac
"${build[@]}" -project "$project" -scheme "$name" -configuration Release \
  -destination 'generic/platform=macOS' -archivePath "$PWD/app.xcarchive" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic \
  CODE_SIGN_IDENTITY="Apple Development" ENABLE_APP_SANDBOX=YES \
  MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$version" archive
app=$(find app.xcarchive/Products/Applications -maxdepth 1 -name '*.app' -print -quit)
test -n "$app"
if [[ ${SAFARI_USE_EXTENSION_ICON:-} == true ]]; then
  test -s "$app/Contents/Resources/AppIcon.icns"
fi
plist="$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "$SAFARI_BUNDLE_ID"
test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "$version"
cat > export.plist <<PLIST
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>export</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
<key>manageAppVersionAndBuildNumber</key><false/>
<key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST
"${build[@]}" -exportArchive -archivePath "$PWD/app.xcarchive" -exportPath "$PWD/package" \
  -exportOptionsPlist export.plist -allowProvisioningUpdates
set -- package/*.pkg
[[ $# == 1 && -f $1 ]]
pkgutil --check-signature "$1" > signature.txt
grep -Eq "1[.] (3rd Party Mac Developer Installer|Mac Installer Distribution): .* \($APPLE_TEAM_ID\)$" signature.txt
pkgutil --expand-full "$1" expanded
# Validate the actual exported payload, after Xcode has re-signed it.
app=$(find expanded -type d -name '*.app' -prune -print)
[[ -d $app ]]
verify_bundle() {
  local bundle=$1 id=$2 info="$1/Contents/Info.plist"
  codesign --verify --strict --all-architectures -R="anchor apple generic and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\"" "$bundle"
  [[ $(plutil -extract CFBundleIdentifier raw "$info") == "$id" ]]
  [[ $(plutil -extract CFBundleShortVersionString raw "$info") == "$version" ]]
  [[ $(plutil -extract CFBundleVersion raw "$info") == "$version" ]]
  codesign -d --entitlements - --xml "$bundle" > entitlements.plist
  [[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.app-sandbox' entitlements.plist) == true ]]
}
verify_bundle "$app" "$SAFARI_BUNDLE_ID"
extension=$(find "$app/Contents/PlugIns" -type d -name '*.appex' -prune -print)
[[ -d $extension ]]
verify_bundle "$extension" "${SAFARI_EXTENSION_ID:-$SAFARI_BUNDLE_ID.Extension}"
if [[ $mode == export ]]; then
  (set -C; cat "$1" > "$output")
  echo "Verified Safari installer: $output"
  exit 0
fi
if [[ -d $notes ]]; then
  metadata=$notes
else
  metadata=$PWD/metadata
  mkdir -p "$metadata/default"
  cp "$notes" "$metadata/default/release_notes.txt"
fi
export FASTLANE_SKIP_UPDATE_CHECK=1 FASTLANE_OPT_OUT=1
fastlane deliver --pkg "$1" --platform osx --app_identifier "$SAFARI_BUNDLE_ID" \
  --api_key_path "$ASC_KEY_PATH" --app_version "$version" --metadata_path "$metadata" \
  --skip_screenshots true --submit_for_review true --automatic_release true \
  --precheck_include_in_app_purchases false --force true
