"""Structure metrics for a set of seeds, no Blender: the numbers the
reviews measure on the renders.
    python dev/metrics.py 1 2 3 ...     (run from the study folder)

W/DBH     crown width (from the shoots) over trunk diameter; SF photos 17-20
base      lowest tenth of the sidewalk-side shoots, metres above clearance
fork      lowest junction on the trunk where a limb of a quarter of the
          trunk's thickness leaves (0 for stems from the base)
rev       share of branches over 1 m that end heading the opposite
          horizontal way from how they started; 'up' for the upper crown
flare     trunk radius at 5 cm over radius at diameter height
"""
import sys
import numpy as np
sys.path.insert(0, '.')
from growth import grow, CURB, reversals, first_fork


def flare(t):
    pos, r, par = t.pos, t.radius, t.parent

    def section(z):
        i = np.flatnonzero((pos[par[1:], 2] <= z) & (pos[1:, 2] > z)) + 1
        return np.sqrt((r[i]**2).sum())
    return section(.05)/section(t.stats['dbh_height_m'])


if __name__ == '__main__':
    print('seed form          DBH   W  W/DBH   H  base  fork  rev  up   flare stems')
    for s in map(int, sys.argv[1:]):
        t = grow(s); st = t.stats
        w = max(np.ptp(t.sites[:, 0]), np.ptp(t.sites[:, 1])) + .5
        side = t.sites[:, 1] >= CURB
        base = np.percentile(t.sites[side, 2], 10) - st['clearance_m']
        a, u = reversals(t)
        print(f"{s:4d} {st['form'] + (' young' if st['young'] else ''):12s} {st['dbh_cm']:5.1f} {w:4.1f} "
              f"{w/st['dbh_cm']*100:5.1f} {st['height_m']:4.1f} {base:5.2f} {first_fork(t):5.2f} "
              f"{a:4.2f} {u:4.2f} {flare(t):5.2f} {st['stems_at_dbh']:3d}")
