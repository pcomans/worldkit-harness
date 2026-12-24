#!/bin/bash
# Render seeds into a run folder. Run it under the machine lock:
#   node tools/machine-lock.mjs run --name=pine --budget-min=<minutes> -- dev/batch.sh RUNDIR "SEEDS" [render.py args...]
# Pass --no-blend for check runs. Needs WK_PYTHON (see README).
here=$(cd "$(dirname "$0")/.." && pwd)
out=$1; seeds=$2; shift 2
py=${WK_PYTHON:?set WK_PYTHON to a Python with bpy}
mkdir -p "$out"
for s in $seeds; do
  rm -rf "$out/$s"
  "$py" -B -u "$here/render.py" "$s" "$out/$s" "$@" > "$out/$s.log" 2>&1 || echo "seed $s failed"
  grep -h "Saved:" "$out/$s.log" | tail -3
done
