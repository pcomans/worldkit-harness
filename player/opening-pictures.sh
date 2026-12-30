#!/bin/sh
# Lists the pictures the player opens with: the JPEGs in the folder $WK_PICTURES, and nothing else may be there.
set -eu
[ -z "${WK_PICTURE:-}" ] || { echo "WK_PICTURE is now WK_PICTURES: a folder of JPEGs, shown in turn" >&2; exit 1; }
case $WK_PICTURES in /*) ;; *) echo "WK_PICTURES must be a full path" >&2; exit 1 ;; esac
cd "$WK_PICTURES"
names=$(ls)
[ -n "$names" ] || { echo "no pictures in $WK_PICTURES" >&2; exit 1; }
odd=$(echo "$names" | grep -v -x '[a-z0-9-][a-z0-9-]*\.jpg' || true)
[ -z "$odd" ] || { echo "$WK_PICTURES may only hold pictures named like city-hall.jpg, not: $odd" >&2; exit 1; }
echo "$names"
