#!/bin/zsh
# usage: sheets.sh ROUND -> contact sheets in $WK_SCRATCH/trees/southern-magnolia/out/ROUND
# (expects seed-N/*.jpg). Needs WK_SCRATCH, and WK_LABEL_FONT: a .ttf file for the labels.
set -e
: "${WK_SCRATCH:?set WK_SCRATCH (paths.example.sh)}"
: "${WK_LABEL_FONT:?set WK_LABEL_FONT to a .ttf file for the labels}"
cd $WK_SCRATCH/trees/southern-magnolia/out/$1
F=$WK_LABEL_FONT
# views VIEW: labelled montage arguments (-label "seed N" FILE ...) for one view
views() { args=(); for s in 1 2 3 4 5 6 7 8 9 10; do [[ -f seed-$s/$1.jpg ]] && args+=(-label "seed $s" seed-$s/$1.jpg); done; }
sheet() { views $1; magick montage -font $F -pointsize 22 "${args[@]}" -tile $2 -geometry $3 -background '#222' -fill white $4; }
sheet front 5x2 960x720+4+4 whole-trees.jpg
sheet lineup 10x1 +0+4 lineup.jpg
sheet trunk 5x2 640x480+4+4 trunks.jpg
sheet bark 5x2 640x480+4+4 barks.jpg
sheet foliage 5x2 640x480+4+4 foliage.jpg
ls -la *.jpg
