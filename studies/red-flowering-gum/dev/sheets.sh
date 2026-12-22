#!/bin/zsh
# Review sheets from a run folder with seed-1 ... seed-10 (scratch tool).
# usage: sheets.sh RUNDIR
set -e
R=$1
cd $R
seeds=(1 2 3 4 5 6 7 8 9 10)
fronts=(); lineups=()
for s in $seeds; do
  [ -f seed-$s/front.jpg ] && fronts+=(seed-$s/front.jpg)
  [ -f seed-$s/lineup.jpg ] && lineups+=(seed-$s/lineup.jpg)
done
(( ${#fronts} )) && magick montage $fronts -tile 5x2 -geometry 960x720+4+4 -background '#1d2226' fronts.jpg
# Identical orthographic frames side by side: one common scale.
(( ${#lineups} )) && magick $lineups +append -resize 50% lineup.jpg
for v in trunk bark foliage fruit; do
  imgs=(); for s in $seeds; do [ -f seed-$s/$v.jpg ] && imgs+=(seed-$s/$v.jpg); done
  (( ${#imgs} )) && magick montage $imgs -tile 5x2 -geometry 640x480+4+4 -background '#1d2226' $v.jpg
done
ls -la *.jpg
