#!/bin/bash
# Review sheets for one batch of seeds (scratch tool):
#   sheets.sh RUN_DIR OUT_PREFIX [seeds...]
# RUN_DIR holds s1, s2, ... each with front/lineup/trunk/bark/foliage/head/bare/barehead jpgs and tree.json.
set -euo pipefail
F=${WK_LABEL_FONT:?set WK_LABEL_FONT (paths.local.sh)}
run=$1; out=$2; shift 2
seeds=${*:-1 2 3 4 5 6 7 8 9 10}
tmp=$run/_sheet; mkdir -p "$tmp"
fronts=(); lineup=(); trunks=(); foliage=(); heads=(); barks=(); bare=()
label() { magick "$1" -resize 720x -gravity north -background '#222' -fill white -font "$F" -pointsize 22 -splice 0x34 -annotate +0+5 "$2" "$3"; }
for s in $seeds; do
  d=$run/s$s
  info="$(python3 -c "import json;n=json.load(open('$d/tree.json'));print(n['regime'], n.get('habit',''), str(n['dbh_in'])+' in DBH', str(n['top_m'])+' m')")"
  label "$d/front.jpg" "seed $s  $info" "$tmp/f$s.jpg"; fronts+=("$tmp/f$s.jpg")
  [ -f "$d/lineup.jpg" ] && lineup+=("$d/lineup.jpg")
  [ -f "$d/trunk.jpg" ] && { label "$d/trunk.jpg" "seed $s trunk" "$tmp/t$s.jpg"; trunks+=("$tmp/t$s.jpg"); }
  [ -f "$d/bark.jpg" ] && { label "$d/bark.jpg" "seed $s bark at 1.4 m" "$tmp/b$s.jpg"; barks+=("$tmp/b$s.jpg"); }
  [ -f "$d/foliage.jpg" ] && { label "$d/foliage.jpg" "seed $s foliage" "$tmp/l$s.jpg"; foliage+=("$tmp/l$s.jpg"); }
  [ -f "$d/head.jpg" ] && { label "$d/head.jpg" "seed $s head / first limbs" "$tmp/h$s.jpg"; heads+=("$tmp/h$s.jpg"); }
  [ -f "$d/bare.jpg" ] && { label "$d/bare.jpg" "seed $s leafless" "$tmp/x$s.jpg"; bare+=("$tmp/x$s.jpg"); }
  [ -f "$d/barehead.jpg" ] && { label "$d/barehead.jpg" "seed $s head, leafless" "$tmp/y$s.jpg"; bare+=("$tmp/y$s.jpg"); }
done
montage "${fronts[@]}" -tile 5x -geometry +4+4 -background '#222' "${out}-seeds.jpg"
if [ ${#lineup[@]} -gt 0 ]; then
  magick "${lineup[@]}" +append -resize 3600x -background '#222' -gravity north -splice 0x40 -gravity northwest -fill white -font "$F" -pointsize 26 \
    -annotate +12+6 "seeds ${seeds// /, } left to right, one scale; grey figure 1.75 m; frame 24 m tall" "${out}-lineup.jpg"
fi
[ ${#trunks[@]} -gt 0 ] && montage "${trunks[@]}" -tile 5x -geometry +4+4 -background '#222' "${out}-trunks.jpg"
[ ${#barks[@]} -gt 0 ] && montage "${barks[@]}" -tile 5x -geometry +4+4 -background '#222' "${out}-bark.jpg"
[ ${#foliage[@]} -gt 0 ] && montage "${foliage[@]}" -tile 5x -geometry +4+4 -background '#222' "${out}-foliage.jpg"
[ ${#heads[@]} -gt 0 ] && montage "${heads[@]}" -tile 5x -geometry +4+4 -background '#222' "${out}-heads.jpg"
[ ${#bare[@]} -gt 0 ] && montage "${bare[@]}" -tile 4x -geometry +4+4 -background '#222' "${out}-bare.jpg"
ls -la "${out}"-*.jpg
