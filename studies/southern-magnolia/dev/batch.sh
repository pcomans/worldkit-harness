#!/bin/zsh
# usage: batch.sh ROUND FIRST LAST [render args]
#   -> $WK_SCRATCH/trees/southern-magnolia/out/ROUND/seed-N, seeds FIRST..LAST in one lock take.
# Needs WK_PYTHON (a Python with the bpy module), WK_SCRATCH and WK_MACHINE_LOCK
# (paths.example.sh). Refuses to start with under 8 GB free where scratch lives.
set -e
: "${WK_PYTHON:?set WK_PYTHON to a Python with the bpy module}"
: "${WK_SCRATCH:?set WK_SCRATCH (paths.example.sh)}"
: "${WK_MACHINE_LOCK:?set WK_MACHINE_LOCK (paths.example.sh)}"
R=$1; A=$2; B=$3; shift 3
STUDY=${0:A:h:h}
REPO=${STUDY:h:h}
OUT=$WK_SCRATCH/trees/southern-magnolia/out/$R
df -h "$WK_SCRATCH" | tail -1
FREE=$(df -g "$WK_SCRATCH" | awk 'NR==2{print $4}')
(( FREE >= 8 )) || { echo "LOW DISK: ${FREE} GB free, not starting"; exit 3; }
mkdir -p $OUT
cd $STUDY
node $REPO/tools/machine-lock.mjs run --name=magnolia-$R-$A-$B --budget-min=30 -- zsh -c "for s in {$A..$B}; do rm -rf '$OUT'/seed-\$s; '$WK_PYTHON' -B -u render.py \$s '$OUT'/seed-\$s $* || exit 1; done" 2>&1 | grep --line-buffered -E "Saved|Error|error|Traceback|line [0-9]|WAIT"
exit ${pipestatus[1]}
