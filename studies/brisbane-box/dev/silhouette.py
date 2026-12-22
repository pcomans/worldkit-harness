"""Side silhouettes of grown specimens (wood black, shoot sites grey) as one
PGM image, without Blender: a quick check of crown form and framework.

    python -B dev/silhouette.py OUT.pgm SEED [SEED ...]
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import growth  # noqa: E402

SCALE = 20.0          # pixels per metre
W, H = 340, 400       # pixels per specimen


def draw(im, q, r, value):
    x, z = int(W / 2 + q[0] * SCALE), int(H - 5 - q[2] * SCALE)
    if 0 <= x < W and 0 <= z < H:
        im[max(0, z - r):z + r + 1, max(0, x - r):x + r + 1] = value


def silhouette(seed):
    g = growth.grow(seed)
    im = np.full((H, W), 255, np.uint8)
    for Q, _ in growth.shoot_points(g['sites'], 'leaf', 9):
        for q in Q:
            draw(im, q, 0, 110)
    P, r, par = g['P'], g['r'], g['parent']
    for i in range(1, len(P)):
        for t in np.linspace(0, 1, 6):
            draw(im, P[par[i]] + (P[i] - P[par[i]]) * t, max(0, int(r[i] * SCALE)), 0)
    im[:, -1] = 128
    return im


if __name__ == '__main__':
    im = np.hstack([silhouette(int(s)) for s in sys.argv[2:]])
    with open(sys.argv[1], 'wb') as f:
        f.write(b'P5 %d %d 255\n' % (im.shape[1], im.shape[0]) + im.tobytes())
