#!/bin/zsh
# One machine-lock take: render the given seeds of review round TAG.
#   dev/round.sh TAG "1 2 3" [render.py options]
# Needs WK_PYTHON (a Python with bpy), WK_SCRATCH and WK_MACHINE_LOCK.
# The first take of a round snapshots this study's source; later takes of
# the same round reuse it. Output: $WK_SCRATCH/trees/new-zealand-christmas-tree/runs/TAG/SEED.
# Refuses to start with under 8 GB free.
: ${WK_PYTHON:?} ${WK_SCRATCH:?} ${WK_MACHINE_LOCK:?}
study=${0:A:h:h}
tag=$1; seeds=$2; shift 2
free=$(df -g $WK_SCRATCH | awk 'NR==2 {print $4}')
if (( free < 8 )); then echo "only ${free} GB free: not starting"; exit 3; fi
B=$WK_SCRATCH/trees/new-zealand-christmas-tree/runs/$tag; mkdir -p $B
[ -d $B/src ] || { cp -R $study $B/src; rm -rf $B/src/dev; }
J=$B/job-${seeds// /-}.sh
cat > $J <<JOB
#!/bin/zsh
# A failed seed stops the take and fails it.
set -e -o pipefail
cd $B/src
for s in ${seeds}; do
  rm -rf $B/\$s
  $WK_PYTHON -B -u render.py \$s $B/\$s $* > $B/\$s.log 2>&1 || { tail -20 $B/\$s.log; exit 1; }
  grep -E "Saved:" $B/\$s.log
done
JOB
chmod +x $J
node $study/../../tools/machine-lock.mjs run --name=nzxmas-$tag --budget-min=30 --max-wait-min=240 --max-load-wait-min=240 -- $J
