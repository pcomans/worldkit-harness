"""Proportions table for a set of seeds, no Blender: trunk diameter (and
the stems it is measured over), height, crown width (measured on the shoots), lowest shoot over the
sidewalk and parking lane (8 ft) and over the travel lane (14 ft, from
2.4 m out from the curb), crown overhang past the curb.
    python dev/measure.py 1 2 3 ...     (run from the study folder)"""
import sys
import numpy as np
sys.path.insert(0, '.')
from growth import grow, CURB, LANE

print('seed form      DBH_cm stems  H_m  W_m  low_walk_park_m low_travel_m overhang_m roots')
for s in map(int, sys.argv[1:]):
    t = grow(s); st = t.stats
    road = t.sites[:, 1] < LANE
    lo_s = t.sites[~road, 2].min()
    lo_r = t.sites[road, 2].min() if road.any() else float('nan')
    over = CURB - min(t.sites[:, 1].min(), t.pos[:, 1].min())
    w = max(np.ptp(t.sites[:, 0]), np.ptp(t.sites[:, 1])) + .5     # clusters reach about .25 m
    print(f"{s:4d} {st['form'] + (' young' if st['young'] else ''):9s} {st['dbh_cm']:6.1f} {st['stems_at_dbh']:5d} "
          f"{st['height_m']:4.1f} {w:4.1f} {lo_s:15.2f} {lo_r:12.2f} {max(over, 0):10.1f} {st['aerial_root_strands']:5d}")
