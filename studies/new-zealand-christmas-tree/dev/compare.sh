#!/bin/zsh
# Side-by-side sheet: reference photographs (top row of each pair) above
# renders of round TAG. Photos stay in scratch; so does the sheet.
#   WK_SCRATCH=... WK_LABEL_FONT=... dev/compare.sh TAG
set -e
: ${WK_SCRATCH:?} ${WK_LABEL_FONT:?}
H=$WK_SCRATCH/trees/new-zealand-christmas-tree; R=$H/refs/inat/large; B=$H/runs/$1; O=$B/sheets; mkdir -p $O/_c
row() { # out label files...
  local out=$1 lab=$2; shift 2
  local i=0; local parts=()
  for f in $@; do i=$((i+1)); magick $f -resize 420x560^ -gravity center -extent 420x560 $O/_c/$i.jpg; parts+=$O/_c/$i.jpg; done
  magick $parts +append -gravity NorthWest -font $WK_LABEL_FONT -pointsize 26 -fill white -undercolor '#000a' -annotate +10+10 " $lab " $out
}
row $O/_c/a.jpg "photos: SF street trees" $R/{15212716_1,173900_1,148719891_0,293854988_0,135609264_0,36205618_0}.jpg
row $O/_c/b.jpg "renders: seeds 1-6 front" $B/{1,2,3,4,5,6}/front.jpg
row $O/_c/c.jpg "photos: bark, aerial roots, leaves" $R/{14738105_1,26781462_2,328837790_2,13750219_1,13843781_3,35870531_3}.jpg
row $O/_c/d.jpg "renders: bark, trunk and foliage close-ups" $B/3/bark.jpg $B/8/bark.jpg $B/8/trunk.jpg $B/2/bark.jpg $B/3/foliage.jpg $B/8/foliage.jpg
magick $O/_c/{a,b,c,d}.jpg -append -resize 2400x $O/compare.jpg
rm -rf $O/_c; echo $O/compare.jpg
