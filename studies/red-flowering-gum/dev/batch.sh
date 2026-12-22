#!/bin/zsh
# usage: WK_PYTHON=<python with bpy> batch.sh RUNDIR "seeds" [render.py args...]
# Runs seeds sequentially; call it under the machine lock.
out=$1; seeds=$2; shift 2
here=${0:A:h}
mkdir -p $out
for s in ${=seeds}; do
  "${WK_PYTHON:?set WK_PYTHON to the bpy Python}" -B -u $here/../render.py $s $out/seed-$s "$@" > $out/seed-$s.log 2>&1 || echo "seed $s FAILED"
  echo "seed $s done"
done
