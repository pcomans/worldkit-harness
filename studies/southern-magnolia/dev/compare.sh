#!/bin/zsh
# usage: compare.sh ROUND -> $WK_SCRATCH/trees/southern-magnolia/out/ROUND/compare.jpg:
# renders beside the reference photos in $WK_SCRATCH/trees/southern-magnolia/refs/key
# (fetch_refs.sh). Scratch only; the photos never enter the study.
# Needs WK_SCRATCH, and WK_LABEL_FONT: a .ttf file for the labels.
set -e
: "${WK_SCRATCH:?set WK_SCRATCH (paths.example.sh)}"
: "${WK_LABEL_FONT:?set WK_LABEL_FONT to a .ttf file for the labels}"
S=$WK_SCRATCH/trees/southern-magnolia
K=$S/refs/key; F=$WK_LABEL_FONT
cd $S/out/$1
tile() { magick "$1" -resize 600x450^ -gravity center -extent 600x450 -font $F -pointsize 20 -fill white -undercolor '#0008' -gravity southwest -annotate +6+6 "$2" "$3"; }
rm -rf cmp; mkdir -p cmp
i=0
# Photo:render pairs, matched by form and size to the seeds of round 2 on.
for pair in "370661713_0:seed-4/front.jpg" "401677225_0:seed-2/front.jpg" "344446403_0:seed-6/front.jpg" "347964556_0:seed-1/front.jpg" "38408037_0:seed-7/front.jpg" "48870048_2:seed-4/bark.jpg" "309051282_2:seed-9/bark.jpg" "43016303_0:seed-7/trunk.jpg" "381879757_0:seed-5/foliage.jpg" "201646116_0:seed-2/foliage.jpg"; do
  ref=${pair%%:*}; ren=${pair#*:}
  [[ -f $ren && -f $K/$ref.jpg ]] || { echo "skip $pair"; continue; }
  i=$((i+1))
  tile $K/$ref.jpg "photo (iNat ${ref%_*})" cmp/$i-a.jpg
  tile $ren "render $ren" cmp/$i-b.jpg
done
files=(); for j in $(seq 1 $i); do files+=(cmp/$j-a.jpg cmp/$j-b.jpg); done
magick montage $files -tile 2x -geometry +3+3 -background '#222' compare.jpg
rm -rf cmp
ls -la compare.jpg
