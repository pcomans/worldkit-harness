#!/usr/bin/env bash
# Runs in a disposable Apple Silicon checkout under the machine lock.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${WK_BUILD:?}" "${GITHUB_ACTIONS:?}" "${WK_WORLD_CHANNEL:?}"
[[ $(uname -m) == arm64 ]]
scratch=$(mktemp -d "$RUNNER_TEMP/mac.XXXXXX")
# The pinned commit alone: the street models and textures the app carries.
export WK_ASSETS="$scratch/assets"
git init -q "$WK_ASSETS"
git -C "$WK_ASSETS" fetch -q --depth 1 https://github.com/pcomans/worldkit-assets.git \
  "$(node -p 'JSON.parse(require("fs").readFileSync("assets.lock.json")).commit')"
node tools/world-assets.mjs install
git clone -q --depth 1 https://github.com/pcomans/worldkit-places.git "$scratch/places"
WK_PLACES=$(cat "$scratch/places/teleports.txt")
export WK_PLACES WK_PICTURE="$scratch/opening.jpg"
git -C "$WK_ASSETS" show FETCH_HEAD:opening.jpg > "$WK_PICTURE"
player/mac-app.sh "$scratch"
app="$scratch/WorldKit.app"
test -s "$app/Contents/Resources/player/opening.jpg"
lipo "$app/Contents/MacOS/worldkit-player" -verify_arch arm64
# A signing run can test against the public fixture before launch.
# An automatic release always has to open its embedded production channel.
options=(--size 640x360 --shot "$scratch/launch.png")
if [[ -n "${WK_SMOKE_CHANNEL:-}" ]]; then options+=(--world "$WK_SMOKE_CHANNEL"); fi
env -u WK_WORLD_CHANNEL -u WK_PLACES perl -e 'alarm 600; exec @ARGV' \
  "$app/Contents/MacOS/worldkit-player" "${options[@]}" 2>&1 | tee "$scratch/launch.log"
node .github/mac/check-launch.mjs "$scratch/launch.log" "$scratch/launch.png"
ditto -c -k --keepParent "$app" unsigned.zip
du -sh "$app" unsigned.zip
