#!/usr/bin/env bash
# Builds "WorldKit Bevy.app" in the folder given, for this Mac: signed only for running here.
# WK_WORLD_CHANNEL names the world the app opens; WK_PLACES lists where its Teleport menu goes,
# a place on each line: `name: lat,lon[,height|ground[,heading[,pitch]]]`.
set -euo pipefail
: "${WK_WORLD_CHANNEL:?}" "${1:?where to put the app}"
out=$(cd "$1" && pwd)/"WorldKit Bevy.app"
cd "$(dirname "$0")"
streets=~/.worldkit-cache/streets
[ -f "$streets/index.json" ] || { echo "no street files in $streets" >&2; exit 1; }
cargo build --release
version=$(cargo metadata --no-deps --format-version 1 | python3 -c 'import json,sys; print(json.load(sys.stdin)["packages"][0]["version"])')
target=$(cargo metadata --no-deps --format-version 1 | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')
# The list of places is read before the options, so a mistake in it shows here and not to a person.
if "$target/release/worldkit-player" --none 2>&1 | grep '^WK_PLACES'; then exit 1; fi
rm -rf "$out"
mkdir -p "$out/Contents/MacOS" "$out/Contents/Resources/player"
cp "$target/release/worldkit-player" "$out/Contents/MacOS/"
cp ../game/textures/player/avatar.glb ../game/textures/player/avatar_wordmark.png "$out/Contents/Resources/player/"
cp -R "$streets" "$out/Contents/Resources/streets"
cp ../LICENSE ../LICENSE-ASSETS.md "$out/Contents/Resources/"
cat > "$out/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>worldkit-player</string>
<key>CFBundleIdentifier</key><string>build.worldkit.player.bevy</string>
<key>CFBundleName</key><string>WorldKit Bevy</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.games</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$out/Contents/Info.plist"
codesign --force --sign - "$out"
codesign --verify --strict "$out"
du -sh "$out"
