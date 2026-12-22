#!/bin/bash
# sheets.sh RUN_DIR : whole-tree sheet (front, seeds in order), lineup at one scale, trunk and foliage sheets.
# Needs WK_LABEL_FONT (paths.local.sh): the .ttf for labels.
set -u
: "${WK_LABEL_FONT:?set WK_LABEL_FONT (paths.local.sh)}"
R=$1; F=$WK_LABEL_FONT
cd $R
seeds=$(ls -d seed-* | sed 's/seed-//' | sort -n)
args=(); for s in $seeds; do [ -f seed-$s/front.jpg ] && args+=(-label "seed $s" seed-$s/front.jpg); done
montage -font $F -pointsize 22 "${args[@]}" -tile 5x -geometry 640x480+3+3 -background '#1d1d1d' -fill '#ddd' whole-trees.jpg
for s in $seeds; do [ -f seed-$s/lineup.jpg ] || continue; W=$(magick identify -format %w seed-$s/lineup.jpg); H=$(magick identify -format %h seed-$s/lineup.jpg)
  CW=$((W*62/100)); magick seed-$s/lineup.jpg -gravity center -crop ${CW}x${H}+0+0 +repage -font $F -pointsize 26 -fill white -gravity north -annotate +0+12 "seed $s" tile-lineup-$s.jpg; done
montage $(for s in $seeds; do echo tile-lineup-$s.jpg; done) -tile x1 -geometry +0+0 lineup.jpg
rm -f tile-lineup-*.jpg
for v in trunk foliage; do
  args=(); for s in $seeds; do [ -f seed-$s/$v.jpg ] && args+=(-label "seed $s" seed-$s/$v.jpg); done
  [ ${#args[@]} -gt 0 ] && montage -font $F -pointsize 22 "${args[@]}" -tile 5x -geometry 640x480+3+3 -background '#1d1d1d' -fill '#ddd' $v-closeups.jpg
done
ls -la *.jpg
