"""Front-view skeleton sketch without Blender: quick check of branch form.
Wood black, branches that reverse their heading red, shoot sites green,
the sidewalk clearance blue.
    python dev/sketch.py OUT.ppm SEED [SEED...]   (run from the study folder)"""
import sys
import numpy as np
sys.path.insert(0, '.')
from growth import grow, reversals

W, H, S = 520, 480, 40.          # pixels per tree, pixels per metre


def draw(seed):
    t = grow(seed)
    img = np.full((H, W, 3), 255, np.uint8)
    p = t.pos; par = t.parent

    def px(x, z):
        return int(W/2 + x*S), int(H - 10 - z*S)
    for s in t.sites:
        u, v = px(s[0], s[2])
        img[max(v - 2, 0):v + 3, max(u - 2, 0):u + 3] = (150, 215, 150)
    rev = set()
    for ch in reversals(t, chains_out=True):
        rev.update(ch[1:])
    for i in range(1, len(p)):
        a, b = p[par[i]], p[i]
        w = max(1, int(round(t.radius[i]*2*S)))
        if t.radius[i] < .004:
            continue
        col = (220, 0, 0) if i in rev else (0, 0, 0)
        for f in np.linspace(0, 1, 6):
            u, v = px(*(a[[0, 2]]*(1 - f) + b[[0, 2]]*f))
            img[max(v - w//2, 0):max(v + w//2 + 1, 0), max(u - w//2, 0):max(u + w//2 + 1, 0)] = col
    v = px(0, t.stats['clearance_m'])[1]
    img[v, ::4] = (0, 0, 255)
    return img


out = sys.argv[1]
im = np.concatenate([draw(int(s)) for s in sys.argv[2:]], 1)
with open(out, 'wb') as f:
    f.write(b'P6 %d %d 255\n' % (im.shape[1], im.shape[0])); f.write(im.tobytes())
