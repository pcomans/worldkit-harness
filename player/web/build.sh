#!/bin/sh
# Builds the player for the browser into target/web (or the folder named). Needs WK_WORLD_CHANNEL
# and wasm-bindgen-cli in the version Cargo.lock has.
set -eu
cd "$(dirname "$0")/.."
: "${WK_WORLD_CHANNEL:?name the world: an https URL ending in /channels/v1.json}"
out=${1:-target/web}
# No paths of this machine in what is published.
export RUSTFLAGS="--remap-path-prefix=$(cd .. && pwd)=worldkit --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=crates"
cargo build --release --target wasm32-unknown-unknown
mkdir -p "$out/assets"
wasm-bindgen --target web --no-typescript --remove-name-section --out-dir "$out" --out-name player \
  "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/worldkit-player.wasm"
cp web/index.html web/worker.js "$out/"
cp ../game/textures/player/avatar.glb "$out/assets/"
