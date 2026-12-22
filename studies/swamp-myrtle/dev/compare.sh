#!/bin/zsh
# Renders beside reference photos, for review only. The photos and the sheet
# stay outside the repository.
# usage: compare.sh <round dir> <photo dir>   (photos named <observation>_<n>.jpg)
set -e
R=${1:A}; P=${2:A}
FONT=${WK_LABEL_FONT:?source paths.local.sh for WK_LABEL_FONT}
cd $R
row() {  # label render photo photo out
  montage -font $FONT -pointsize 20 -fill '#dddddd' -background '#1c1c1c' \
    -label "$1 (render)" $2 -label "photo: iNat $(basename $3 | cut -d_ -f1)" $3 \
    -label "photo: iNat $(basename $4 | cut -d_ -f1)" $4 -tile 3x1 -geometry 620x620+5+5 $5
}
row "whole tree, leader" seed-${S1:-3}/front.jpg $P/50073281_2.jpg $P/87945598_2.jpg cmp-1.jpg
row "whole tree, broad" seed-${S2:-4}/front.jpg $P/94282440_0.jpg $P/129196443_1.jpg cmp-2.jpg
row "trunk" seed-${S3:-7}/trunk.jpg $P/306144795_1.jpg $P/104043611_1.jpg cmp-3.jpg
row "bark" seed-${S4:-4}/bark.jpg $P/313766739_2.jpg $P/313250348_1.jpg cmp-4.jpg
row "foliage" seed-${S5:-1}/foliage.jpg $P/53797712_0.jpg $P/183752471_0.jpg cmp-5.jpg
row "multi-stem" seed-${S6:-9}/side.jpg $P/399938632_1.jpg $P/142029080_0.jpg cmp-6.jpg
montage cmp-?.jpg -tile 1x6 -geometry +0+0 -background '#1c1c1c' compare.jpg
rm cmp-?.jpg
echo compare.jpg
