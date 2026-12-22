"""Crown share, see-through gaps and lowest shoots over the walk for seeds.
usage (from the study folder): python dev/crowncheck.py 1 12"""
import sys
sys.path.insert(0, '.')
import numpy as np
import growth
from test_growth import crown_share, gaps, floor

for seed in range(int(sys.argv[1]), int(sys.argv[2]) + 1):
    t = growth.grow(seed)
    walk = t.sites[t.sites[:, 1] >= growth.CURB]
    print(f"{seed:2d} {t.stats['form']:8s} dbh {t.stats['dbh_cm']:5.1f} H {t.stats['height_m']:5.2f} "
          f"crown {crown_share(t):.2f} gaps {gaps(t):.3f} low walk {walk[:, 2].min():.2f} sites {len(t.sites)}")
