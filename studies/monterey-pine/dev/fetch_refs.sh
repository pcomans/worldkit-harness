#!/bin/bash
# Fetch the README's reference photos into OUT (scratch only, never the repo).
out=${1:?usage: fetch_refs.sh OUT}; mkdir -p "$out/inat" "$out/calscape"
ua='worldkit-reference-fetch'
cal=https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata
for f in Pinus_radiata_image62.jpg Pinus_radiata_image68.jpg 0087.jpeg 0089.jpeg 1342_3162_2235_0003.jpeg \
         0000_0000_1101_0246.jpeg 0000_0000_1101_0269.jpeg Pinus_radiata_image3.jpg 0084.jpeg; do
  [ -s "$out/calscape/$f" ] || curl -sfL -A "$ua" "$cal/$f" -o "$out/calscape/$f" || echo "failed $f"
done
for id in 24472398 68553279 258325820 102738895 11745175 579781 37178365; do
  [ -n "$(ls "$out/inat/$id"_* 2>/dev/null)" ] && continue
  curl -sf -A "$ua" "https://api.inaturalist.org/v1/observations/$id" \
    | python3 -c "import json,sys;[print(p['url'].replace('square','large')) for p in json.load(sys.stdin)['results'][0]['photos'][:3]]" \
    | { i=0; while read u; do curl -sfL -A "$ua" "$u" -o "$out/inat/${id}_$i.jpg"; i=$((i+1)); sleep 1; done; }
  sleep 1
done
