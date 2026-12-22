#!/usr/bin/env bash
# Runs in a disposable Apple Silicon checkout under the machine lock.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${GITHUB_RUN_NUMBER:?}" "${GITHUB_ACTIONS:?}"
[[ $(uname -m) == arm64 ]]
scratch=$(mktemp -d "$RUNNER_TEMP/mac.XXXXXX")
version=4.7.2
fetch() {
  local file="Godot_v$version-stable_$1"
  curl --fail --location --retry 3 -o "$scratch/$file" \
    "https://github.com/godotengine/godot-builds/releases/download/$version-stable/$file"
  printf '%s  %s\n' "$2" "$scratch/$file" | shasum -a 256 -c -
}
fetch macos.universal.zip c58a24e31d720be9d62f60cb5627c4e695fb72f21b0cfe1bc9ccaa9a3b3ba63e
fetch export_templates.tpz f298490b8d44d934be425a5a65a51bf15f422428b229a06a6e11d9ffea248011
ditto -x -k "$scratch/Godot_v$version-stable_macos.universal.zip" "$scratch"
export WH_GODOT="$scratch/Godot.app/Contents/MacOS/Godot"
export GODOT_CPP="$scratch/godot-cpp" MESHOPT_BUILD_DIR="$scratch/objects"
git clone --quiet --depth 1 --branch 10.0.0-stable https://github.com/godotengine/godot-cpp.git "$GODOT_CPP"
[[ $(git -C "$GODOT_CPP" rev-parse HEAD) == 507ed9d840c01a3c5b2a39af8bb4000bfac30bf5 ]]

# Ship dependency notices from the pinned inputs alongside the project licenses.
mkdir "$scratch/Licenses"
cp LICENSE LICENSE-ASSETS.md "$scratch/Licenses/"
cp "$GODOT_CPP/LICENSE.md" "$scratch/Licenses/godot-cpp.md"
cp game/addons/meshopt_decoder/thirdparty/meshoptimizer/LICENSE.md "$scratch/Licenses/meshoptimizer.md"
cat > "$scratch/notices.gd" <<'GD'
extends SceneTree
func _initialize():
	var file := FileAccess.open("res://Licenses/Godot.txt", FileAccess.WRITE)
	file.store_line(Engine.get_license_text())
	file.store_line(JSON.stringify(Engine.get_copyright_info(), "  "))
	file.store_line(JSON.stringify(Engine.get_license_info(), "  "))
	file.close()
	quit()
GD
# The official template contains only .universal. Godot selects an exact
# filename for arm64. Prepare its input before export, leaving the app intact.
(
  cd "$scratch"
  "$WH_GODOT" --headless --script notices.gd
  test -s Licenses/Godot.txt
  unzip -qj ./*.tpz templates/macos.zip
  unzip -q macos.zip
  mv Licenses macos_template.app/Contents/Resources/
  bin=macos_template.app/Contents/MacOS/godot_macos_release
  lipo "$bin.universal" -thin arm64 -output "$bin.arm64"
  dest="$HOME/Library/Application Support/Godot/export_templates/$version.stable"
  mkdir -p "$dest"
  zip -qry "$dest/macos.zip" macos_template.app
)
python3 -m venv "$scratch/venv"
"$scratch/venv/bin/pip" install 'scons==4.11.1'
export SCONS="$scratch/venv/bin/scons"
mkdir -p "$MESHOPT_BUILD_DIR"
game/addons/meshopt_decoder/build.sh macos

npm ci --ignore-scripts
project="$scratch/player"
node tools/world-release.mjs stage-player game "$project" "${WK_WORLD_CHANNEL:?}"
sed -i '' "s/^application\/version=.*/application\/version=\"$GITHUB_RUN_NUMBER\"/" "$project/export_presets.cfg"
mkdir -p "$project/.godot"
echo res://addons/meshopt_decoder/meshopt_decoder.gdextension > "$project/.godot/extension_list.cfg"
"$WH_GODOT" --headless --path "$project" --import 2>&1 | tee "$scratch/import.log"
out="$scratch/worldkit.app"
"$WH_GODOT" --headless --path "$project" --export-release macOS "$out" 2>&1 | tee "$scratch/export.log"
if grep -E '^[[:space:]]*(SCRIPT )?ERROR:' "$scratch/import.log" "$scratch/export.log"; then exit 1; fi
test -s "$out/Contents/Resources/Licenses/Godot.txt"
test -s "$out/Contents/Resources/worldkit.pck"
lipo "$out/Contents/MacOS/worldkit" -verify_arch arm64
lipo "$out/Contents/Frameworks/libmeshopt_decoder.macos.template_release.arm64.dylib" -verify_arch arm64
# A signing run can test against the public fixture before launch.
# An automatic release always has to open its embedded production channel.
options=(--measure --quit)
if [[ -n "${WK_SMOKE_CHANNEL:-}" ]]; then
  options+=(--world=real "--world-file=$WK_SMOKE_CHANNEL")
fi
"$out/Contents/MacOS/worldkit" --headless -- "${options[@]}" 2>&1 | tee "$scratch/launch.log"
node .github/mac/check-launch.mjs "$scratch/launch.log"
ditto -c -k --keepParent "$out" unsigned.zip
du -sh "$out" unsigned.zip
