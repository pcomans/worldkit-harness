#!/bin/zsh
# Render one review round of seeds under the machine lock, one take per seed group.
#   dev/round.sh ROUND "1 2 3 4" "5 6 7" "8 9 10" -- [render.py options]
# Needs WK_SCRATCH and WK_MACHINE_LOCK (paths.local.sh) and WK_PYTHON (Python with bpy).
# Before each take it checks free disk and stops under 8 GB; it waits 61 s between takes.
set -u
here=${0:A:h}
study=${here:h}
repo=${study:h:h}
out=$WK_SCRATCH/trees/brisbane-box/runs/$1; shift
groups=()
while [ "$1" != "--" ]; do groups+=("$1"); shift; done; shift
mkdir -p $out
first=1
for grp in "${groups[@]}"; do
  [ $first = 1 ] || sleep 61
  first=0
  free=$(df -g "$WK_SCRATCH" | tail -1 | awk '{print $4}')
  if [ "$free" -lt 8 ]; then echo "STOP: ${free} GB free before seeds $grp"; exit 3; fi
  node $repo/tools/machine-lock.mjs run --name=brisbane-box --budget-min=30 --max-wait-min=240 -- \
    $here/job.sh $out "$grp" "$@" 2>&1 | grep -v WAITING | tail -3
  echo "take done: $grp $(date +%H:%M)"
done
