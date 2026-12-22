"""Skeleton preview without Blender: front (x-z) and top (x-y) projections,
two trees per row. sketch.py OUT.ppm SEED... (scratch tool)"""
import os
import sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import growth


def draw(tree, size=420, span=24.):
    img = np.ones((size, size * 2, 3)) * .95
    s = size / span

    def put(p, col, panel):
        x = p[:, 0] * s + size / 2 + panel * size
        y = (size - 1 - p[:, 2] * s) if panel == 0 else (size / 2 - p[:, 1] * s)
        ok = (x >= 0) & (x < size * 2) & (y >= 0) & (y < size)
        img[y[ok].astype(int), x[ok].astype(int)] = col
    for b in tree.branches:
        pts = b.points
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        t = np.linspace(0, arc[-1], max(2, int(arc[-1] * s * 2)))
        q = np.stack([np.interp(t, arc, pts[:, k]) for k in range(3)], 1)
        for panel in (0, 1):
            put(q, (.35, .2, .1) if b.level <= 1 else (.5, .4, .3), panel)
    L = np.array([l[0] for l in tree.leaves])
    for panel in (0, 1):
        put(L, (.2, .6, .2), panel)
    # curb line in the top view
    img[int(size / 2 - tree.curb * s), size:] = (.2, .2, .8)
    return img


seeds = [int(a) for a in sys.argv[2:]]
rows = []
for sd in seeds:
    t = growth.specimen(sd)
    print({k: t.notes[k] for k in t.notes if k in ('seed', 'regime', 'habit', 'dbh_in', 'height_m', 'crown_width_m', 'branches', 'leaves', 'fruit', 'fill_shoots', 'knuckles', 'leaf_area_index')}, flush=True)
    rows.append(draw(t))
if len(rows) % 2:
    rows.append(np.ones_like(rows[0]))
img = np.vstack([np.hstack(rows[i:i + 2]) for i in range(0, len(rows), 2)])
im = (np.clip(img, 0, 1) * 255).astype(np.uint8)
open(sys.argv[1], 'wb').write(b'P6 %d %d 255\n' % (im.shape[1], im.shape[0]) + im.tobytes())
