#!/bin/zsh
# One lock take: render each seed of a group into OUT/seed-N.  job.sh OUT "SEEDS" [render.py options]
here=${0:A:h}
out=$1; seeds=$2; shift 2
cd ${here:h}
for n in ${=seeds}; do
  rm -rf $out/seed-$n
  $WK_PYTHON -B -u render.py $n $out/seed-$n --device GPU "$@" > $out/seed-$n.log 2>&1 || echo "seed $n failed"
done
