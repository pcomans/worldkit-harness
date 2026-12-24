#!/bin/zsh
# Render several seeds in one machine-lock take, from a snapshot of the source
# (so edits made while it waits or runs don't leak into the batch).
#
# usage: dev/batch.sh <tag> <outroot> "<seeds>" [render.py args...]
# needs: WK_PYTHON        a Python with bpy as a module
#        WK_MACHINE_LOCK  the machine lock (from paths.local.sh)
#        WK_SCRATCH       scratch root; extra site-packages (scipy,
#                         scikit-image, pillow) are read from
#                         $WK_SCRATCH/trees/indian-laurel-fig/pylib
set -eu
tag=$1; out=${2:A}; seeds=$3; shift 3
src=${0:A:h:h}
repo=${src:h:h}
: ${WK_PYTHON:?set WK_PYTHON} ${WK_MACHINE_LOCK:?set WK_MACHINE_LOCK} ${WK_SCRATCH:?set WK_SCRATCH}
mkdir -p $out
free=$(df -g $WK_SCRATCH | awk 'NR==2{print $4}')
if (( free < 8 )); then echo "only ${free} GB free: not starting"; exit 3; fi
rm -rf $out/src.$tag; cp -R $src $out/src.$tag
{
  echo '#!/bin/zsh'
  echo "cd ${(q)out}/src.$tag"
  echo "export PYTHONPATH=${(q)WK_SCRATCH}/trees/indian-laurel-fig/pylib"
  echo "for s in $seeds; do rm -rf ${(q)out}/s\$s; ${(q)WK_PYTHON} -B -u render.py \$s ${(q)out}/s\$s ${(q)@} > ${(q)out}/log-s\$s.txt 2>&1 || echo \"seed \$s failed\"; done"
} > $out/inner-$tag.sh
chmod +x $out/inner-$tag.sh
node $repo/tools/machine-lock.mjs run --name=fig-$tag --budget-min=30 --max-wait-min=300 -- $out/inner-$tag.sh
