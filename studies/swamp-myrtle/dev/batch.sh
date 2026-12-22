#!/bin/zsh
# Render seeds and/or the lineup into a round folder, as one machine-lock take.
# usage: batch.sh <round dir> <width> <samples> <seed|lineup> [...]
# The first call snapshots the study's .py files into <round>/src; later calls
# reuse that snapshot, so editing the study does not change a round in flight.
# WK_PYTHON names the Python with bpy.
set -e
R=${1:A}; W=$2; N=$3; shift 3
PY=${WK_PYTHON:?source paths.local.sh}
HERE=${0:A:h}
mkdir -p $R
[ -d $R/src ] || { mkdir -p $R/src && cp $HERE/../*.py $R/src/; }
cd $R/src
for s in "$@"; do
  if [ "$s" = lineup ]; then
    $PY -B -u lineup.py $R/lineup.jpg --width 3000 --samples $N --gpu 2>&1 | grep -E 'placed|Saved|Error|Trace' || true
    zsh $HERE/sheets.sh $R
  else
    rm -rf $R/seed-$s
    $PY -B -u render.py $s $R/seed-$s --width $W --samples $N --gpu --views front side trunk bark foliage 2>&1 | grep -E '^\{|Saved|Error|Trace' || true
  fi
done
echo "done $*"
