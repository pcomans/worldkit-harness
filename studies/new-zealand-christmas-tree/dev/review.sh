#!/bin/zsh
# Render seeds of review round TAG (default 1-10) in takes of three, a minute apart.
#   dev/review.sh TAG ["seeds"] [extra render.py options]
set -e
here=${0:A:h}; tag=$1; all=${2:-"1 2 3 4 5 6 7 8 9 10"}
shift; (( $# )) && shift
seeds=(${=all}); i=1
while (( i <= $#seeds )); do
  $here/round.sh $tag "${seeds[i,i+2]}" --width 960 --samples 32 --views front side bare trunk bark foliage scale "$@"
  i=$((i+3)); if (( i <= $#seeds )); then sleep 65; fi
done
