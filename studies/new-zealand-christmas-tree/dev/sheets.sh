#!/bin/zsh
# Review sheets for round TAG (ImageMagick): five-by-two sheets per view and
# a lineup of the scale views. WK_LABEL_FONT names the label font.
#   WK_PYTHON=... WK_SCRATCH=... WK_LABEL_FONT=... dev/sheets.sh TAG
set -e
: ${WK_PYTHON:?} ${WK_SCRATCH:?} ${WK_LABEL_FONT:?}
B=$WK_SCRATCH/trees/new-zealand-christmas-tree/runs/$1; O=$B/sheets; mkdir -p $O
lab() {
  local t=$($WK_PYTHON -I -c "import json,sys;d=json.load(open(sys.argv[1]));print(f\"seed {d['seed']}  {d['form']}  DBH {d['dbh_cm']} cm  H {d['height_m']} m  W {d['crown_width_m']} m\")" $B/$1/tree.json)
  magick $B/$1/$2.jpg -gravity NorthWest -font $WK_LABEL_FONT -pointsize 22 -fill white -undercolor '#0008' -annotate +8+8 " $t " $O/_$1_$2.jpg
}
for v in front side bare trunk bark foliage; do
  if [ ! -f $B/1/$v.jpg ]; then continue; fi
  for s in {1..10}; do lab $s $v; done
  montage $O/_{1..10}_$v.jpg -tile 5x2 -geometry +3+3 -background '#222' $O/$v.jpg
done
if [ -f $B/1/scale.jpg ]; then
  for s in {1..10}; do magick $B/$s/scale.jpg -gravity South -font $WK_LABEL_FONT -pointsize 64 -fill black -annotate +0+16 "seed $s" $O/_${s}_scale.jpg; done
  magick $O/_{1..10}_scale.jpg +append -resize 4000x $O/lineup.jpg
fi
rm -f $O/_*
ls $O
