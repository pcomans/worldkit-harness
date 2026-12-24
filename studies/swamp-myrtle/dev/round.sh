#!/bin/zsh
# A full round of seeds 1-10 and the lineup as three machine-lock takes of
# about 20 minutes or less, 65 s apart. Stops before a take when the scratch
# disk has under 8 GB free.
# usage: round.sh <round dir> [width] [samples]
# Needs WK_MACHINE_LOCK, WK_PYTHON, WK_SCRATCH and WK_LABEL_FONT from
# paths.local.sh; run from a repository checkout.
R=${1:A}; W=${2:-1000}; N=${3:-40}
HERE=${0:A:h}
: ${WK_MACHINE_LOCK:?source paths.local.sh}
: ${WK_PYTHON:?source paths.local.sh}
: ${WK_SCRATCH:?source paths.local.sh}
: ${WK_LABEL_FONT:?source paths.local.sh}
LOCK=${HERE:h:h:h}/tools/machine-lock.mjs
mkdir -p $R
first=1
for part in "1 2 3 4 5" "6 7 8 9 10" "lineup"; do
  [ $first = 1 ] || sleep 65
  first=0
  free=$(df -k $WK_SCRATCH | awk 'NR==2{print int($4/1048576)}')
  if [ $free -lt 8 ]; then echo "LOW DISK: ${free} GB free, stopping before: $part"; exit 3; fi
  node $LOCK run --name=swamp-myrtle --budget-min=30 --max-load-wait-min=180 -- zsh $HERE/batch.sh $R $W $N ${=part}
done
echo "ROUND COMPLETE"
