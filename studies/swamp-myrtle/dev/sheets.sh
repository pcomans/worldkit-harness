#!/bin/zsh
# Contact sheets of one view across seeds 1-10, labelled, 5 by 2.
# usage: sheets.sh <round dir>
set -e
R=${1:A}
FONT=${WK_LABEL_FONT:?source paths.local.sh for WK_LABEL_FONT}
cd $R
for v in front side trunk bark foliage; do
  args=()
  for s in 1 2 3 4 5 6 7 8 9 10; do
    [ -f seed-$s/$v.jpg ] && args+=(-label "seed $s" seed-$s/$v.jpg)
  done
  montage -font $FONT -pointsize 22 -fill '#dddddd' -background '#1c1c1c' \
    $args -tile 5x2 -geometry 760x570+5+5 sheet-$v.jpg
done
echo sheets
