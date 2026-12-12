#!/usr/bin/env bash
# Run only on a trusted Mac with Xcode signing set up for the existing app.
set -euo pipefail
zip=$1 version=$2 notes=$3
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
command -v fastlane >/dev/null
ditto -x -k "$zip" extension
name=${SAFARI_APP_NAME:?Set the macOS app name}
tool=safari-web-extension-packager
if ! xcrun --find "$tool" >/dev/null 2>&1; then tool=safari-web-extension-converter; fi
xcrun "$tool" "$PWD/extension" --project-location "$PWD/native" \
  --app-name "$name" --bundle-identifier "$SAFARI_BUNDLE_ID" \
  --macos-only --swift --copy-resources --no-open --no-prompt
project=$(find native -name '*.xcodeproj' -print -quit)
test -n "$project"
xcodebuild -project "$project" -scheme "$name" -configuration Release \
  -destination 'generic/platform=macOS' -archivePath "$PWD/app.xcarchive" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic \
  MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$version" archive
app=$(find app.xcarchive/Products/Applications -maxdepth 1 -name '*.app' -print -quit)
test -n "$app"
plist="$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "$SAFARI_BUNDLE_ID"
test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "$version"
cat > export.plist <<PLIST
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>export</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
<key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$PWD/app.xcarchive" -exportPath "$PWD/package" \
  -exportOptionsPlist export.plist -allowProvisioningUpdates
set -- package/*.pkg
[[ $# == 1 && -f $1 ]]
pkgutil --check-signature "$1"
mkdir -p metadata/default
cp "$notes" metadata/default/release_notes.txt
export FASTLANE_SKIP_UPDATE_CHECK=1 FASTLANE_OPT_OUT=1
fastlane deliver --pkg "$1" --platform osx --app_identifier "$SAFARI_BUNDLE_ID" \
  --api_key_path "$ASC_KEY_PATH" --app_version "$version" --metadata_path "$PWD/metadata" \
  --skip_screenshots true --submit_for_review true --automatic_release true \
  --precheck_include_in_app_purchases false --force true
