"""Skeleton clearance by zone for seeds: wood (radius-aware, outside the
cutout), shoot sites, aerial roots; and crown depth.
    python dev/clearcheck.py 1 12     (run from the study folder)"""
import sys, time
sys.path.insert(0, '.')
import numpy as np
import growth as g

def floor(p):
    return np.where(p[..., 1] < g.LANE, g.CLEAR14, g.CLEAR8)

a, b = int(sys.argv[1]), int(sys.argv[2])
for seed in range(a, b + 1):
    t0 = time.time()
    t = g.grow(seed)
    p, r = t.pos, t.radius
    bad = (p[:, 2] - r < floor(p)) & ~g.in_bay(p, r)
    bad[0] = False
    reach = np.hypot(p[bad, 0], p[bad, 1]).max() if bad.any() else 0
    s = t.sites
    side = s[:, 1] >= g.CURB
    rt = np.concatenate(t.roots) if t.roots else np.zeros((0, 3))
    rbad = (rt[:, 2] < floor(rt)).sum() if len(rt) else 0
    H = t.stats['height_m']
    zb = np.arange(0, H + .25, .25)
    wid = np.array([np.ptp(s[(s[:, 2] >= z0) & (s[:, 2] < z0 + .25), 0]) + .5
                    if ((s[:, 2] >= z0) & (s[:, 2] < z0 + .25)).sum() > 2 else 0 for z0 in zb])
    low = zb[np.flatnonzero(wid > .35*wid.max())[0]]
    base = np.percentile(s[side, 2], 5) if side.any() else np.nan
    print(f"{seed:2d} {t.stats['form']:8s} dbh {t.stats['dbh_cm']:5.1f} H {H:5.2f} W {t.stats['crown_width_m']:5.2f} "
          f"lean {t.stats['lean_deg']:4.1f} wood<clr {bad.sum():4d} reach {reach:4.2f} "
          f"site min walk {s[side,2].min():4.2f} park {s[(s[:,1]<g.CURB)&(s[:,1]>=g.LANE),2].min() if ((s[:,1]<g.CURB)&(s[:,1]>=g.LANE)).any() else 0:4.2f} "
          f"base p5 {base:4.2f} crown {(H-base)/H:.2f} silh {(H-low)/H:.2f} roots<clr {rbad} sites {len(s)} nodes {len(p)} {time.time()-t0:.1f}s")
