#!/bin/zsh
# Download the reference photographs listed in REFERENCES.md into scratch, for
# comparison only (never into the repository or an asset).  dev/fetch_refs.sh
set -eu
here=${0:A:h}
dst=$WK_SCRATCH/trees/brisbane-box/refs/inat
mkdir -p $dst
for id in $(grep -o 'observations/[0-9]*' ${here:h}/REFERENCES.md | cut -d/ -f2); do
  [ -e $dst/${id}_0.jpg ] && continue
  i=-1
  for u in $(curl -sf -A worldkit-reference-study "https://api.inaturalist.org/v1/observations/$id" | jq -r '.results[0].photos[].url' | head -4); do
    i=$((i+1)); curl -sf -A worldkit-reference-study -o $dst/${id}_$i.jpg "${u/square/large}"
  done
  sleep 1
done
ls $dst | wc -l
