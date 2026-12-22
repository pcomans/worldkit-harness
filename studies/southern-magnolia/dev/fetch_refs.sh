#!/bin/zsh
# usage: fetch_refs.sh -> $WK_SCRATCH/trees/southern-magnolia/refs/key/OBS_I.jpg (large size),
# the iNaturalist photos compare.sh sets beside the renders. Reference only; kept in scratch.
set -e
: "${WK_SCRATCH:?set WK_SCRATCH (paths.example.sh)}"
K=$WK_SCRATCH/trees/southern-magnolia/refs/key; mkdir -p $K
for ref in 370661713_0 401677225_0 344446403_0 347964556_0 38408037_0 48870048_2 309051282_2 43016303_0 381879757_0 201646116_0; do
  obs=${ref%_*}; i=${ref#*_}
  [[ -s $K/$ref.jpg ]] && continue
  url=$(curl -sf -A "tree-study-ref-fetch" "https://api.inaturalist.org/v1/observations/$obs" | jq -r ".results[0].photos[$i].url" | sed 's/square/large/')
  [[ $url == http* ]] || { echo "no photo $ref"; continue; }
  curl -sf -A "tree-study-ref-fetch" -o $K/$ref.jpg "$url" && echo "got $ref"
  sleep 1
done
ls -la $K
