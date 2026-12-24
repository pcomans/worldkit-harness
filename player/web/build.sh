#!/bin/sh
# Builds the player for the browser into target/web (or the folder named). Needs WK_WORLD_CHANNEL,
# WK_PLACES (as mac-app.sh does) and wasm-bindgen-cli in the version Cargo.lock has.
set -eu
cd "$(dirname "$0")/.."
: "${WK_WORLD_CHANNEL:?name the world: an https URL ending in /channels/v1.json}"
: "${WK_PLACES:?list where the Teleport menu goes}"
out=${1:-target/web}
# No paths of this machine in what is published.
export RUSTFLAGS="--remap-path-prefix=$(cd .. && pwd)=worldkit --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=crates --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/git/checkouts=crates"
node -e 'import("../tools/world-assets.mjs").then(a => { const p = a.installProblem(".."); if (p) { console.error(p + ": run node tools/world-assets.mjs install"); process.exit(1); } })'
cargo build --profile web --target wasm32-unknown-unknown
rm -rf "$out/assets/streets"
mkdir -p "$out/assets"
wasm-bindgen --target web --no-typescript --remove-name-section --out-dir "$out" --out-name player \
  "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/web/worldkit-player.wasm"
cp web/index.html web/worker.js "$out/"
cp assets/avatar.glb "$out/assets/"
cp -R streets "$out/assets/"
