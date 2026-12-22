#!/bin/bash
# Renders beside reference photographs (scratch only; photos never leave it):
#   compare.sh RUN_DIR REFS_DIR OUT.jpg NATURAL_SEED NATURAL_SEED2 POLLARD_SEED
set -euo pipefail
F=${WK_LABEL_FONT:?set WK_LABEL_FONT (paths.local.sh)}
run=$1; R=$2; out=$3; nat=$4; nat2=$5; pol=$6
tmp=$run/_compare; mkdir -p "$tmp"
pair() {  # pair NAME PHOTO RENDER LABEL
  magick "$2" -auto-orient -resize 640x480^ -gravity center -extent 640x480 "$tmp/$1-a.jpg"
  magick "$3" -resize 640x480^ -gravity center -extent 640x480 "$tmp/$1-b.jpg"
  magick "$tmp/$1-a.jpg" "$tmp/$1-b.jpg" +append -gravity north -background '#222' -fill white -font "$F" -pointsize 20 \
    -splice 0x30 -annotate +0+4 "$4   (left: photo, right: render)" "$tmp/$1.jpg"
}
pair crown "$R/16611272_0.jpg" "$run/s$nat/front.jpg" "street crown: Marina District (iNat 16611272) vs seed $nat"
pair crown2 "$R/8990657_0.jpg" "$run/s$nat2/front.jpg" "street crown: iNat 8990657 vs seed $nat2"
pair leaves "$R/92177653_3.jpg" "$run/s$nat/foliage.jpg" "leaves: Cole St (iNat 92177653) vs seed $nat"
pair bark "$R/43014017_1.jpg" "$run/s$nat/bark.jpg" "bark: iNat 43014017 vs seed $nat"
pair pollard "$R/55825410_0.jpg" "$run/s$pol/front.jpg" "summer pollard: Music Concourse (iNat 55825410) vs seed $pol"
pair head "$R/78932997_1.jpg" "$run/s$pol/head.jpg" "pollard head: Civic Center (iNat 78932997) vs seed $pol"
pair framework "$R/78932997_0.jpg" "$run/s$pol/barehead.jpg" "pollard framework in spring: Civic Center (iNat 78932997) vs seed $pol leafless"
magick "$tmp/crown.jpg" "$tmp/crown2.jpg" "$tmp/leaves.jpg" "$tmp/bark.jpg" "$tmp/pollard.jpg" "$tmp/head.jpg" "$tmp/framework.jpg" -append "$out"
ls -la "$out"
