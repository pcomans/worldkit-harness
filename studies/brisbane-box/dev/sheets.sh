#!/bin/zsh
# Review sheets for a rendered round: whole.jpg (front views, seeds in order),
# lineup.jpg (one common scale) and one sheet per close-up view.  dev/sheets.sh ROUND
set -eu
font=${WK_LABEL_FONT:?set WK_LABEL_FONT (paths.local.sh)}
r=$WK_SCRATCH/trees/brisbane-box/runs/$1
cd $r
seeds=(${(f)"$(ls -d seed-*(/) | sed 's/seed-//' | sort -n)"})
label() { jq -r '"seed \(.seed) · \(.habit) · DBH \(.dbh_measured_in) in · \(.height*10|round/10) m tall · \(.width*10|round/10) m wide"' seed-$1/tree.json; }
for view in front lineup trunk foliage crown; do
  args=()
  for s in $seeds; do [ -f seed-$s/$view.jpg ] && args+=(-label "$(label $s)" seed-$s/$view.jpg); done
  [ ${#args} -gt 0 ] || continue
  case $view in
    front)  montage -font $font -pointsize 18 $args -tile 5x -geometry 520x+6+6 -background white whole.jpg ;;
    lineup) montage -font $font -pointsize 15 $args -tile ${#seeds}x -geometry x900+0+4 -background white lineup.jpg ;;
    *)      montage -font $font -pointsize 18 $args -tile 5x -geometry 560x+6+6 -background white $view-sheet.jpg ;;
  esac
done
ls -la *.jpg
