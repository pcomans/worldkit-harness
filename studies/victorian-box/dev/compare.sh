#!/bin/bash
# Renders beside reference photographs, for review only.  The photos stay in
# $WK_SCRATCH/trees/victorian-box/refs and the sheet beside the round's
# renders: never commit either.
#   compare.sh ROUND
set -euo pipefail
: "${WK_SCRATCH:?set WK_SCRATCH (paths.example.sh)}"
: "${WK_LABEL_FONT:?set WK_LABEL_FONT to a .ttf for the sheet labels}"
HERE=$WK_SCRATCH/trees/victorian-box
R=$HERE/refs; O=$HERE/rounds/$1
cell() { magick "$1" -resize 640x480^ -gravity center -extent 640x480 -gravity south -fill white -undercolor '#000a' -font "$WK_LABEL_FONT" -pointsize 20 -annotate +0+6 " $2 " "$3"; }
T=$(mktemp -d "$O/cmpXXXX")
cell $R/selectree/pittosporum-undulatum-tree-2.jpg "photo: SF street tree (SelecTree)" $T/01.jpg
cell $O/seed-1/front.jpg "render: seed 1" $T/02.jpg
cell $R/selectree/pittosporum-undulatum-tree-3.jpg "photo: multi-stem (SelecTree)" $T/03.jpg
cell $O/seed-2/front.jpg "render: seed 2" $T/04.jpg
cell $R/selectree/pittosporum-undulatum-tree.jpg "photo: mature tree (SelecTree)" $T/05.jpg
cell $O/seed-9/front.jpg "render: seed 9" $T/06.jpg
cell $R/selectree/pittosporum-undulatum-bark.jpg "photo: bark (SelecTree)" $T/07.jpg
cell $O/seed-7/trunk.jpg "render: seed 7 trunk" $T/08.jpg
cell $R/commons/Pittosporum-undulatum-SF25080-02.jpg "photo: foliage (Commons)" $T/09.jpg
cell $O/seed-1/foliage.jpg "render: seed 1 foliage" $T/10.jpg
cell $R/selectree/pittosporum-undulatum-fruit.jpg "photo: winter capsules (SelecTree)" $T/11.jpg
cell $O/seed-4/foliage.jpg "render: seed 4 foliage" $T/12.jpg
montage $T/*.jpg -geometry +4+4 -tile 4x -background '#1d1d1d' $O/compare.jpg
rm -rf "$T"
