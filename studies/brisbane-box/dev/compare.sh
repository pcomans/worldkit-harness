#!/bin/zsh
# Renders beside reference photographs, kept in scratch only.  dev/compare.sh ROUND
set -eu -o pipefail
s=$WK_SCRATCH/trees/brisbane-box
r=$s/runs/$1
p=$s/refs/inat
row() { montage "$@" -tile ${#}x -geometry 420x420+4+4 -background white miff:-; }
# Whole trees on SF streets, trunks and bark, foliage and capsules.
{
  row $r/seed-{1,4,7}/front.jpg $p/241904509_0.jpg $p/138000495_3.jpg $p/123285994_0.jpg
  row $r/seed-{2,5,9}/trunk.jpg $p/240030806_2.jpg $p/170898386_0.jpg $p/138000495_2.jpg
  row $r/seed-{3,8}/foliage.jpg $r/seed-6/crown.jpg $p/202121054_0.jpg $p/262733267_0.jpg $p/240030806_3.jpg
} | montage - -tile 1x -geometry +0+6 -background white $r/compare.jpg
echo $r/compare.jpg
