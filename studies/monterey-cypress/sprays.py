"""Foliage sprays: the unit of a Monterey cypress crown. Pure NumPy.

Monterey cypress foliage is a dense mass of cord-like shoots: tiny scale
leaves (1-2 mm, closely pressed in four ranks) clothe every shoot, so the
ultimate branchlets read as rounded green cords about 1.5-2 mm thick.
They branch irregularly in all directions (not in flat fans as in Thuja or
Chamaecyparis), crowded and short, 1-3 cm between forks. A spray is the
end of a branchlet: a woody axis bare and brown at its old end, then
clothed with side shoots that fork two or three times more, the newest
growth at the ends brighter. The axis runs along +Z from the origin; the
spray is somewhat wider in X than in Y, as sprays on a branch are.

Each strand stores `tone` (0 at its base, 1 at its tip), `age` (0 this
year's growth, 1 the oldest leaves, deep in the spray), `sl` (metres along
the cord, for the scale-leaf pattern) and a material index (0 leaves,
1 bare wood).
"""
from math import pi

import numpy as np

SINGLE = 8        # single sprays
COMPOUND = 4      # branchlets carrying several sprays (big crowns)
PROTOTYPES = SINGLE + COMPOUND
GOLDEN = pi * (3 - 5 ** .5)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def frame(d):
    a = np.array([1., 0., 0.]) if abs(d[0]) < .9 else np.array([0., 1., 0.])
    x = unit(np.cross(d, a))
    return x, np.cross(d, x)


class Builder:
    def __init__(self):
        self.V, self.F, self.M, self.T, self.G, self.S = [], [], [], [], [], []
        self.n = 0

    def strand(self, pts, width, sides, mat, age, sl0=0., cap=True):
        """A strand of `sides`-gonal section along pts (k, 3); width (k,) is
        the half-width at each point. A closed tip if cap."""
        k = len(pts)
        tan = unit(np.gradient(pts, axis=0))
        x, _ = frame(tan[0])
        xs = []
        for t in tan:
            x = unit(x - np.dot(x, t) * t)
            xs.append(x)
        xs = np.array(xs)
        ys = np.cross(tan, xs)
        a = np.arange(sides) * 2 * pi / sides + pi / sides
        ring = np.cos(a)[None, :, None] * xs[:, None, :] + np.sin(a)[None, :, None] * ys[:, None, :]
        v = (pts[:, None, :] + width[:, None, None] * ring).reshape(-1, 3)
        idx = np.arange(k * sides).reshape(k, sides)
        nxt = np.roll(idx, -1, axis=1)
        f = np.stack([idx[:-1], nxt[:-1], nxt[1:], idx[1:]], -1).reshape(-1, 4)
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        tone = np.repeat(arc / max(arc[-1], 1e-6), sides)
        sl = np.repeat(arc + sl0, sides)
        if cap:
            # A blunt tip: the last ring closes to a tiny ring a little
            # beyond (quads throughout: a quad with a repeated corner is
            # dropped as degenerate and would leave the tip open).
            tip = pts[-1] + tan[-1] * width[-1] * 1.2 + width[-1] * .08 * ring[-1]
            v = np.vstack([v, tip])
            last = idx[-1]
            f = np.vstack([f, np.stack([last, np.roll(last, -1), np.roll(last, -1) + sides, last + sides], -1)])
            tone = np.r_[tone, np.ones(sides)]
            sl = np.r_[sl, np.full(sides, sl[-1] + width[-1])]
        self.V.append(v)
        self.F.append(f + self.n)
        self.M.append(np.full(len(f), mat))
        self.T.append(tone)
        self.G.append(np.full(len(v), age))
        self.S.append(sl)
        self.n += len(v)

    def arrays(self):
        return (np.concatenate(self.V), np.concatenate(self.F), np.concatenate(self.M),
                np.concatenate(self.T).astype(np.float32), np.concatenate(self.G).astype(np.float32),
                np.concatenate(self.S).astype(np.float32))


# Half-widths of the shoots (metres) by how many forks they are from the
# tip: fixed, whatever the tree's size, as a cypress's shoots are.
SHOOT_W = (.00082, .00095, .00115, .0014)


def shoot(b, rng, p0, d, length, order, age, flat):
    """A leafy shoot, crooked at every node, crowded with side shoots that
    fork again in all directions, `order` more times. Adds strands to b."""
    step = .0055
    k = max(2, int(round(length / step))) + 1
    dirs = [d]
    for _ in range(k - 2):
        dirs.append(unit(dirs[-1] + rng.normal(0, .22, 3) * np.array([1., flat, 1.])))
    pts = np.vstack([p0, p0 + np.cumsum(np.array(dirs) * (length / (k - 1)), axis=0)])
    u = np.linspace(0, 1, k)
    # Scale leaves pressed to the cord: it stays nearly as thick to its
    # blunt tip.
    w = SHOOT_W[order] * (1 - .12 * u ** 2)
    b.strand(pts, w, 5, 0, age, sl0=rng.uniform(0, .01))
    if order == 0:
        return
    # Side shoots from most nodes, round the cord at random.
    gap = (.0, .0042, .0065, .0095)[order]
    m = max(1, int(length * .82 / gap * rng.uniform(.85, 1.15)))
    for j in range(m):
        f = .16 + .84 * (j + rng.uniform(.15, .85)) / m
        x = f * (k - 1)
        i = min(int(x), k - 2)
        q = pts[i] + (pts[i + 1] - pts[i]) * (x - i)
        dd = unit(pts[i + 1] - pts[i])
        e1, e2 = frame(dd)
        phi = rng.uniform(0, 2 * pi)
        side = unit((e1 * np.cos(phi) + e2 * np.sin(phi)) * np.array([1., flat, 1.]))
        ang = rng.uniform(.55, 1.05)
        nd = unit(dd * np.cos(ang) + side * np.sin(ang))
        ls = length * rng.uniform(.38, .6) * (1.12 - .5 * f)
        if order == 1:
            ls = rng.uniform(.005, .013) * (1.15 - .4 * f)
        shoot(b, rng, q, nd, ls, order - 1, max(age - .25, 0), flat)


def spray(index):
    """One of a fixed set of foliage sprays, deterministic per index: a
    woody axis carrying crowded tufts of cord-like shoots in all
    directions, a little wider across (X) than deep (Y)."""
    rng = np.random.default_rng(np.random.SeedSequence([1167, 78, index]))
    b = Builder()
    up = np.array([0., 0., 1.])
    L = rng.uniform(.3, .38)
    flat = rng.uniform(.75, .9)
    k = 16
    u = np.linspace(0, 1, k)[:, None]
    bow = unit(rng.normal(0, 1, 3) * np.array([1., .3, 0.]))
    axis = u * L * up + bow * u ** 2 * L * .15
    # The old woody axis, bare at its base.
    r0 = .0034
    b.strand(axis, np.linspace(r0, r0 * .5, k), 6, 1, 1., cap=False)
    n = int(rng.integers(18, 23))
    for j in range(n):
        f = float(np.clip(.14 + .84 * (j + rng.uniform(-.3, .3)) / (n - 1), .12, .98))
        i = min(int(f * (k - 1)), k - 2)
        q = axis[i] + (axis[i + 1] - axis[i]) * (f * (k - 1) - i)
        d = unit(axis[i + 1] - axis[i])
        e1, e2 = frame(d)
        phi = j * GOLDEN + rng.normal(0, .4)
        side = unit((e1 * np.cos(phi) + e2 * np.sin(phi)) * np.array([1., flat, 1.]))
        ang = rng.uniform(.6, 1.05) * (1.1 - .3 * f)
        nd = unit(d * np.cos(ang) + side * np.sin(ang))
        ls = L * rng.uniform(.3, .42) * (1 - .55 * abs(f - .45) / .55) + .035
        shoot(b, rng, q, nd, ls, 3, .9 - .6 * f, flat)
    # The leading shoot carries on past the last branchlet.
    shoot(b, rng, axis[-1], unit(axis[-1] - axis[-2]), L * .28, 3, .1, flat)
    return b.arrays()


def rotation(z, x):
    """Rows: the frame whose +Z is z and +X lies towards x."""
    z = unit(z)
    x = unit(x - z * np.dot(x, z))
    return np.array([x, np.cross(z, x), z])


def compound(index):
    """A branchlet of an old crown: a woody twig carrying three to five
    sprays fanned across it, one card in the game for what a big crown
    shows as one mass. The shoots are the same as a single spray's."""
    rng = np.random.default_rng(np.random.SeedSequence([1167, 79, index]))
    L = rng.uniform(.6, .75)
    k = 16
    u = np.linspace(0, 1, k)[:, None]
    bow = unit(rng.normal(0, 1, 3) * np.array([1., .3, 0.]))
    axis = u * L * np.array([0., 0., 1.]) + bow * u ** 2 * L * .12
    parts = []
    b = Builder()
    b.strand(axis, np.linspace(.0075, .0035, k), 7, 1, 1., cap=False)
    parts.append(b.arrays())
    n = int(rng.integers(4, 7))
    for j in range(n):
        f = .25 + .75 * j / (n - 1) if j < n - 1 else 1.
        i = min(int(f * (k - 1)), k - 2)
        q = axis[i] + (axis[i + 1] - axis[i]) * (f * (k - 1) - i)
        side = (-1) ** j * rng.uniform(.6, 1.1) if j < n - 1 else 0.
        d = unit(np.array([side, rng.normal(0, .25), 1.]))
        R = rotation(d, np.array([1., rng.normal(0, .2), 0.]))
        V, F, M, T, G, S = spray((index * 5 + j) % SINGLE)
        sc = rng.uniform(.9, 1.05)
        parts.append((V * sc @ R + q, F, M, T, G, S))
    off = np.cumsum([0] + [len(p[0]) for p in parts[:-1]])
    return (np.concatenate([p[0] for p in parts]), np.concatenate([p[1] + o for p, o in zip(parts, off)]),
            np.concatenate([p[2] for p in parts]), np.concatenate([p[3] for p in parts]),
            np.concatenate([p[4] for p in parts]), np.concatenate([p[5] for p in parts]))


def prototype(index):
    return spray(index) if index < SINGLE else compound(index - SINGLE)


def coverage(index, px=256):
    """How much of the spray's square-on silhouette box is leaf (a quick
    raster of its strands seen along Y, the card's view)."""
    V, F, M, *_ = spray(index)
    x, z = V[:, 0], V[:, 2]
    lo, hi = np.array([x.min(), z.min()]), np.array([x.max(), z.max()])
    s = (px - 1) / (hi - lo).max()
    img = np.zeros((px, px), bool)
    q = ((np.c_[x, z] - lo) * s).astype(int)
    for f in F:
        c = q[f]
        a, bq = c.min(0), c.max(0)
        img[a[1]:bq[1] + 1, a[0]:bq[0] + 1] = True
    box = (hi - lo) * s
    return img.sum() / max(box[0] * box[1], 1)
