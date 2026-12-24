#!/bin/bash
# Render one review round (seeds 1-10, front/trunk/foliage, then the lineup)
# and build the contact sheets.  Scratch tooling, not part of the study.
#   review.sh ROUND [render|sheets|all]   output: $WK_SCRATCH/trees/victorian-box/rounds/ROUND
#   review.sh check SEED                   output: $WK_SCRATCH/trees/victorian-box/checks/sSEED
# Needs WK_PYTHON (a Python with the bpy module), WK_LABEL_FONT (a .ttf for
# the sheet labels), WK_SCRATCH and WK_MACHINE_LOCK (paths.example.sh).
# Machine rules: one lock take per seed (well under 20 min), at least 60 s
# between takes, and no take starts with under 8 GB free on the scratch volume.
set -euo pipefail
: "${WK_PYTHON:?set WK_PYTHON to a Python with the bpy module}"
: "${WK_LABEL_FONT:?set WK_LABEL_FONT to a .ttf for the sheet labels}"
: "${WK_SCRATCH:?set WK_SCRATCH (paths.example.sh)}"
: "${WK_MACHINE_LOCK:?set WK_MACHINE_LOCK (paths.example.sh)}"
SRC=$(cd "$(dirname "$0")/.." && pwd)
LOCK=$(cd "$SRC/../.." && pwd)/tools/machine-lock.mjs
HERE=$WK_SCRATCH/trees/victorian-box
PY=$WK_PYTHON

disk_ok() {
  local free_gb
  free_gb=$(df -g "$WK_SCRATCH" | awk 'NR==2{print $4}')
  df -h "$WK_SCRATCH" | tail -1
  if (( free_gb < 8 )); then echo "DISK LOW: ${free_gb} GB free, not starting $1" >&2; exit 3; fi
}
take() {  # take NAME SEED OUTDIR
  disk_ok "$1"
  node $LOCK run --name=victorian-box-$1 --budget-min=30 --max-wait-min=240 -- \
    $PY -B -u $SRC/render.py $2 $3 --views ${VIEWS:-front trunk foliage} --width ${WIDTH:-1400} --samples ${SAMPLES:-96} 2>&1 \
    | grep -E 'Traceback|Error|seed' | cut -c1-300 || true
}

ROUND=$1; WHAT=${2:-all}
if [[ $ROUND == check ]]; then
  OUT=$HERE/checks/s$WHAT; rm -rf "$OUT"; mkdir -p "$HERE/checks"
  take check-s$WHAT $WHAT "$OUT"; ls "$OUT"; exit 0
fi
OUT=$HERE/rounds/$ROUND
mkdir -p "$OUT"
if [[ $WHAT == render || $WHAT == all ]]; then
  for s in ${SEEDS:-1 2 3 4 5 6 7 8 9 10}; do
    [ -f $OUT/seed-$s/foliage.jpg ] && continue
    rm -rf $OUT/seed-$s
    take $ROUND-s$s $s $OUT/seed-$s
    sleep 65
  done
  if [ ! -f $OUT/lineup.jpg ]; then
    disk_ok lineup
    node $LOCK run --name=victorian-box-$ROUND-lineup --budget-min=30 --max-wait-min=240 -- \
      $PY -B -u $SRC/lineup.py $OUT/lineup.jpg --width 5200 --samples ${SAMPLES:-96} --blend $OUT/lineup.blend 2>&1 | grep -E 'Traceback|Error' || true
  fi
fi
if [[ $WHAT == sheets || $WHAT == all ]]; then
  cd "$OUT"
  args=()
  for s in 1 2 3 4 5 6 7 8 9 10; do
    info=$($PY -c "import json;d=json.load(open('seed-$s/tree.json'));print(f\"seed $s   DBH {d['dbh_in']} in   {d['height_m']} m   {d['stems']} stem{'s' if d['stems']>1 else ''}\")")
    args+=(-label "$info" seed-$s/front.jpg)
  done
  montage "${args[@]}" -font "$WK_LABEL_FONT" -pointsize 22 -geometry 960x720+6+6 -tile 5x2 -background '#1d1d1d' -fill '#eeeeee' seeds.jpg
  args=(); for s in 1 2 3 4 5 6 7 8 9 10; do args+=(-label "seed $s" seed-$s/trunk.jpg); done
  montage "${args[@]}" -font "$WK_LABEL_FONT" -pointsize 22 -geometry 720x540+6+6 -tile 5x2 -background '#1d1d1d' -fill '#eeeeee' trunks.jpg
  args=(); for s in 1 2 3 4 5 6 7 8 9 10; do args+=(-label "seed $s" seed-$s/foliage.jpg); done
  montage "${args[@]}" -font "$WK_LABEL_FONT" -pointsize 22 -geometry 720x540+6+6 -tile 5x2 -background '#1d1d1d' -fill '#eeeeee' foliage.jpg
  if [ -f lineup.json ]; then
    $PY - <<'EOF'
import json, os, subprocess
m = json.load(open('lineup.json'))
cmd = ['magick', 'lineup.jpg', '-font', os.environ['WK_LABEL_FONT'], '-pointsize', '34', '-fill', 'white', '-stroke', 'black', '-strokewidth', '1']
for t in m['trees']:
    cmd += ['-annotate', f"+{t['px']-40}+60", f"seed {t['seed']}"]
cmd += ['-annotate', f"+{m['figure_px']-60}+60", '1.75 m']
subprocess.run(cmd + ['lineup-labelled.jpg'], check=True)
EOF
  fi
fi
