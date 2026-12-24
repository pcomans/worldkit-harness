#!/bin/bash
# locked.sh NAME COMMAND... : check free disk, then run COMMAND under the machine lock.
# Refuses to start with under 8 GB free on the volume that holds WK_SCRATCH.
# Needs WK_SCRATCH and WK_MACHINE_LOCK (paths.local.sh).
set -u
: "${WK_SCRATCH:?set WK_SCRATCH (paths.local.sh)}"
: "${WK_MACHINE_LOCK:?set WK_MACHINE_LOCK (paths.local.sh)}"
HERE=$(cd "$(dirname "$0")" && pwd)
N=$1; shift
df -h "$WK_SCRATCH" | tail -1
free=$(df -g "$WK_SCRATCH" | awk 'NR==2{print $4}')
if [ "$free" -lt 8 ]; then echo "DISK LOW: ${free} GB free; not starting $N"; exit 3; fi
exec node "$HERE/../../../tools/machine-lock.mjs" run --name="$N" --budget-min=30 --max-wait-min=120 -- "$@"
