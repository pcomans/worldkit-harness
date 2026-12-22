#!/bin/bash
# batch.sh RUN_DIR WIDTH SAMPLES "VIEWS" SEED... : render seeds into RUN_DIR/seed-N.
# Run it under the machine lock (locked.sh). Needs WK_PYTHON: Python with bpy and NumPy.
set -u
: "${WK_PYTHON:?set WK_PYTHON to the Python with bpy and NumPy}"
HERE=$(cd "$(dirname "$0")" && pwd)
R=$1; W=$2; S=$3; V=$4; shift 4
mkdir -p "$R"
for s in "$@"; do
  rm -rf "$R/seed-$s"
  "$WK_PYTHON" -B -u "$HERE/../render.py" "$s" "$R/seed-$s" --width "$W" --samples "$S" --views $V 2>&1 | grep -E "Saved:|rror|Traceback" | cut -c1-200
done
