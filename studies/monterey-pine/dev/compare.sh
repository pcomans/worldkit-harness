#!/bin/bash
# Comparison sheet: reference photos (fetched by fetch_refs.sh, scratch only)
# beside a run's renders. usage: compare.sh REF RUN OUT "FRONT SEEDS" "CLOSE-UP SEED"
ref=$1; r=$2; out=$3; seeds=${4:-"1 2 3 4 5"}; cs=${5:-1}; t=$out-parts; mkdir -p $t
font=${WK_LABEL_FONT:?set WK_LABEL_FONT (see README)}
row() { # name label files...
  local name=$1 lab=$2; shift 2
  magick "$@" -font "$font" -resize x520 -bordercolor '#202020' -border 4 +append -resize '3200x520>' \
    -gravity northwest -fill white -undercolor '#000a' -pointsize 26 -annotate +10+8 " $lab " $t/$name.jpg
}
fronts=(); for s in $seeds; do fronts+=($r/$s/front.jpg); done
row a "Reference crowns: Calscape, iNaturalist SF (579781, 102738895, 11745175)" \
  $ref/calscape/0000_0000_1101_0269.jpeg $ref/calscape/Pinus_radiata_image68.jpg $ref/inat/579781_0.jpg \
  $ref/inat/102738895_0.jpg $ref/inat/11745175_2.jpg $ref/calscape/1342_3162_2235_0003.jpeg
row b "Renders: seeds $seeds (front)" "${fronts[@]}"
row c "Reference bark (iNaturalist SF 258325820, 24472398)  |  renders: trunk, seed $cs" \
  $ref/inat/258325820_2.jpg $ref/inat/24472398_2.jpg $r/$cs/trunk.jpg
row e "Reference cones and foliage (Calscape, iNaturalist 37178365)  |  renders: cones, foliage, seed $cs" \
  $ref/calscape/0000_0000_1101_0246.jpeg $ref/inat/37178365_1.jpg $ref/inat/37178365_2.jpg $r/$cs/cones.jpg $r/$cs/foliage.jpg
magick $t/a.jpg $t/b.jpg $t/c.jpg $t/e.jpg -background '#202020' -gravity center -append $out.jpg
rm -rf $t
