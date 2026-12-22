#!/usr/bin/env bash
# Builds the extension for macOS arm64, Linux x86-64 or web nothreads (debug + release).
# Env: GODOT_CPP (godot-cpp 10.0.0-stable checkout), MESHOPT_BUILD_DIR (scratch dir for objects),
#      EMSDK_ENV (path to emsdk_env.sh of emsdk 4.0.20), SCONS (default: scons).
# Usage: ./build.sh [macos|linux|web|all]  (all builds the host desktop target and web)
set -euo pipefail
cd "$(dirname "$0")"
: "${GODOT_CPP:?set GODOT_CPP}" "${MESHOPT_BUILD_DIR:?set MESHOPT_BUILD_DIR}"
SCONS="${SCONS:-scons}"
JOBS="${JOBS:-$(sysctl -n hw.ncpu 2>/dev/null || nproc)}"
what="${1:-all}"
run() { "$SCONS" -j"$JOBS" godot_cpp="$GODOT_CPP" build_dir="$MESHOPT_BUILD_DIR" "$@"; }
desktop=$what
if [[ $what == all ]]; then
	case $(uname -s) in
		Darwin) desktop=macos ;;
		Linux) desktop=linux ;;
		*) echo "No native meshopt decoder target for $(uname -s)" >&2; exit 2 ;;
	esac
fi
case $desktop in
	macos) arch=arm64 ;;
	linux) arch=x86_64 ;;
	web) ;;
	*) echo "Unknown meshopt decoder target: $what" >&2; exit 2 ;;
esac
if [[ $desktop != web ]]; then
	for t in template_debug template_release; do run platform="$desktop" arch="$arch" target=$t; done
fi
if [[ $what == web || $what == all ]]; then
	: "${EMSDK_ENV:?set EMSDK_ENV to emsdk_env.sh (emsdk 4.0.20)}"
	# shellcheck disable=SC1090
	source "$EMSDK_ENV" >/dev/null 2>&1
	for t in template_debug template_release; do run platform=web threads=no target=$t; done
fi
