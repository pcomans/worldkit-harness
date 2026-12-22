#!/usr/bin/env bash
# On an isolated runner, without executing the app or installing dependencies.
set -euo pipefail
: "${APPLE_TEAM_ID:?}" "${MACOS_CERTIFICATE_PASSWORD:?}" "${MACOS_CERTIFICATE_P12_BASE64:?}"
: "${APPSTORE_API_KEY_ID:?}" "${APPSTORE_API_ISSUER_ID:?}" "${APPSTORE_API_KEY_P8_BASE64:?}"
private=$(mktemp -d "${RUNNER_TEMP:?}/sign.XXXXXX")
chain="$private/sign.keychain-db"
cleanup() {
  rm -f "$private/key.p8" "$private/id.p12"
  if [[ -e "$chain" ]]; then security delete-keychain "$chain"; fi
  rmdir "$private"
}
trap cleanup EXIT
(
  umask 077
  printf %s "$MACOS_CERTIFICATE_P12_BASE64" | base64 -D > "$private/id.p12"
  printf %s "$APPSTORE_API_KEY_P8_BASE64" | base64 -D > "$private/key.p8"
)
unset MACOS_CERTIFICATE_P12_BASE64 APPSTORE_API_KEY_P8_BASE64
# Feed secrets to security on stdin, never as process arguments.
[[ "$MACOS_CERTIFICATE_PASSWORD" != *$'\n'* && "$MACOS_CERTIFICATE_PASSWORD" != *$'\r'* ]] ||
  { echo 'Invalid multiline certificate password' >&2; exit 1; }
password=$(uuidgen)
printf '::add-mask::%s\n' "$password"
keychain() { printf '%s\n' "$1" | security -i >/dev/null; }
keychain "create-keychain -p $password \"$chain\""
security set-keychain-settings -lut 3600 "$chain"
keychain "unlock-keychain -p $password \"$chain\""
escaped=${MACOS_CERTIFICATE_PASSWORD//\\/\\\\}
escaped=${escaped//\"/\\\"}
keychain "import \"$private/id.p12\" -k \"$chain\" -f pkcs12 -P \"$escaped\" -T /usr/bin/codesign"
unset escaped MACOS_CERTIFICATE_PASSWORD
keychain "set-key-partition-list -S apple-tool:,apple:,codesign: -s -k $password \"$chain\""
unset password
existing=("$chain")
while IFS= read -r path; do
  existing+=("$path")
done < <(security list-keychains -d user | sed -E 's/^ *"([^"]+)" *$/\1/')
security list-keychains -d user -s "${existing[@]}"
identity=$(security find-identity -v -p codesigning "$chain" |
  awk -v team="($APPLE_TEAM_ID)" '/Developer ID Application: / && index($0,team) {print $2}')
[[ "$identity" =~ ^[0-9A-Fa-f]{40}$ ]] || { echo 'Expected exactly one matching Developer ID Application identity' >&2; exit 1; }
sign() { codesign --force --options runtime --timestamp --keychain "$chain" --sign "$identity" "$1"; }
app=worldkit.app
for lib in "$app"/Contents/Frameworks/*.dylib; do sign "$lib"; done
sign "$app"
codesign --verify --deep --strict --verbose=2 "$app"
ditto -c -k --keepParent "$app" submission.zip
xcrun notarytool submit submission.zip --key "$private/key.p8" --key-id "$APPSTORE_API_KEY_ID" \
  --issuer "$APPSTORE_API_ISSUER_ID" --wait --timeout 35m --output-format json | tee result.json
jq -e '.status == "Accepted"' result.json
xcrun stapler staple "$app"
zipfile="worldkit-macos-arm64-${GITHUB_SHA:?}.zip"
ditto -c -k --keepParent "$app" "$zipfile"
ditto -x -k "$zipfile" verify
codesign --verify --deep --strict --verbose=2 "verify/$app"
xcrun stapler validate "verify/$app"
spctl --assess --type execute --verbose=2 "verify/$app"
shasum -a 256 "$zipfile" > "$zipfile.sha256"
du -sh "$zipfile" >> "$GITHUB_STEP_SUMMARY"
