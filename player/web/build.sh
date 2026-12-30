#!/bin/sh
# Builds the player for the browser into target/web (or the folder named). Needs WK_WORLD_CHANNEL,
# WK_PLACES and WK_PICTURE (as mac-app.sh does) and wasm-bindgen-cli in the version Cargo.lock has.
set -eu
cd "$(dirname "$0")/.."
: "${WK_WORLD_CHANNEL:?name the world: an https URL ending in /channels/v1.json}"
: "${WK_PLACES:?list where the Teleport menu goes}"
: "${WK_PICTURE:?name the JPEG of this world that the player opens with}"
case $WK_PICTURE in /*) ;; *) echo "WK_PICTURE must be a full path" >&2; exit 1 ;; esac
out=${1:-target/web}
# No paths of this machine in what is published.
export RUSTFLAGS="--remap-path-prefix=$(cd .. && pwd)=worldkit --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=crates --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/git/checkouts=crates"
node -e 'import("../tools/world-assets.mjs").then(a => { const p = a.installProblem(".."); if (p) { console.error(p + ": run node tools/world-assets.mjs install"); process.exit(1); } })'
cargo build --profile web --target wasm32-unknown-unknown
rm -rf "$out"/program "$out"/program-* "$out"/files "$out"/files-*
mkdir -p "$out/program" "$out/files/assets"
wasm-bindgen --target web --no-typescript --remove-name-section --out-dir "$out/program" --out-name player \
  "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/web/worldkit-player.wasm"
cp web/worker.js icon/wordmark.png "$out/program/"
cp "$WK_PICTURE" "$out/program/opening.jpg"
cp assets/avatar.glb "$out/files/assets/"
cp -R streets "$out/files/assets/"
# Each folder is named by what is in it, so that browsers can keep its files for good. The page alone is
# asked for anew. They are apart because most releases change the program and not the files.
named() {
  digest=$(cd "$out/$1" && find . -type f | LC_ALL=C sort | tr '\n' '\0' | xargs -0 shasum -a 256 | shasum -a 256 | cut -c1-16)
  [ ${#digest} = 16 ] || { echo "no digest for $out/$1: is shasum installed?" >&2; exit 1; }
  mv "$out/$1" "$out/$1-$digest"
  echo "$1-$digest"
}
program=$(named program)
files=$(named files)
sed -e "s/@PROGRAM@/$program/" -e "s/@FILES@/$files/" web/index.html > "$out/index.html"
