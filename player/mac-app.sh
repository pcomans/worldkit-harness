#!/usr/bin/env bash
# Builds "WorldKit.app" in the folder given, for this Mac: signed only for running here
# (.github/mac signs the one people download).
# WK_WORLD_CHANNEL names the world the app opens; WK_PLACES lists where its Teleport menu goes,
# a place on each line: `name: lat,lon[,height|ground[,heading[,pitch]]]`; WK_PICTURES is the full path of
# a folder of JPEGs of that world, which it opens with, in turn.
set -euo pipefail
: "${WK_WORLD_CHANNEL:?}" "${WK_PLACES:?list where the Teleport menu goes}" "${WK_PICTURES:?name the folder of JPEGs of this world that the player opens with}" "${1:?where to put the app}"
pictures=$("$(dirname "$0")/opening-pictures.sh")
out=$(cd "$1" && pwd)/"WorldKit.app"
cd "$(dirname "$0")"
node -e 'import("../tools/world-assets.mjs").then(a => { const p = a.installProblem(".."); if (p) { console.error(p + ": run node tools/world-assets.mjs install"); process.exit(1); } })'
cargo build --release
version=$(cargo metadata --no-deps --format-version 1 | python3 -c 'import json,sys; print(json.load(sys.stdin)["packages"][0]["version"])')
target=$(cargo metadata --no-deps --format-version 1 | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')
# The list of places is read before the options, so a mistake in it shows here and not to a person.
said=$("$target/release/worldkit-player" --none 2>&1 || true)
case $said in WK_PLACES*) echo "$said" >&2; exit 1 ;; esac
rm -rf "$out"
mkdir -p "$out/Contents/MacOS" "$out/Contents/Resources/player"
cp "$target/release/worldkit-player" "$out/Contents/MacOS/"
cp assets/avatar.glb "$out/Contents/Resources/player/"
mkdir "$out/Contents/Resources/player/opening"
for name in $pictures; do cp "$WK_PICTURES/$name" "$out/Contents/Resources/player/opening/"; done
cp -R streets "$out/Contents/Resources/streets"
cp icon/WorldKit.icns "$out/Contents/Resources/"
cp ../LICENSE ../LICENSE-ASSETS.md "$out/Contents/Resources/"
python3 -I licences.py > "$out/Contents/Resources/LICENSES-LIBRARIES.txt"
cat > "$out/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>worldkit-player</string>
<key>CFBundleIconFile</key><string>WorldKit</string>
<key>CFBundleIdentifier</key><string>build.worldkit.player</string>
<key>CFBundleName</key><string>WorldKit</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>${WK_BUILD:-$version}</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.games</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$out/Contents/Info.plist"
codesign --force --sign - "$out"
codesign --verify --strict "$out"
du -sh "$out"
