"""Needle tufts: the foliage unit of a Monterey pine.

Pure NumPy. A tuft is the end of a branchlet: a shoot of two or three
seasons whose older part has shed its needles, densely clothed further out
with fascicles of three slender needles (10-15 cm) held forward at 35-55
degrees, ending in a resinous bud. One to three side shoots leave from the
last whorl. Some tufts carry this spring's candle, a pale upright shoot with
short new needles. The shoot runs along +Z from the origin.
"""
from math import pi

import numpy as np

GOLDEN = pi * (3 - 5 ** .5)


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def frame(d):
    a = np.array([1., 0., 0.]) if abs(d[0]) < .9 else np.array([0., 1., 0.])
    x = unit(np.cross(d, a))
    return x, np.cross(d, x)


class Builder:
    def __init__(self):
        self.V, self.F, self.M, self.T, self.G = [], [], [], [], []
        self.n = 0

    def strand(self, pts, width, sides, mat, tone, age, flat=1.):
        """A strand of `sides`-gonal cross-section along pts (k, 3); width
        (k,) is the half-width at each point."""
        k = len(pts)
        tan = np.gradient(pts, axis=0)
        tan = unit(tan)
        x, y = frame(tan[0])
        xs = []
        for t in tan:
            x = unit(x - np.dot(x, t) * t)
            xs.append(x)
        xs = np.array(xs)
        ys = np.cross(tan, xs)
        a = np.arange(sides) * 2 * pi / sides + .3
        ring = (np.cos(a)[None, :, None] * xs[:, None, :] * flat
                + np.sin(a)[None, :, None] * ys[:, None, :])
        v = pts[:, None, :] + width[:, None, None] * ring
        idx = np.arange(k * sides).reshape(k, sides)
        nxt = np.roll(idx, -1, axis=1)
        f = np.stack([idx[:-1], nxt[:-1], nxt[1:], idx[1:]], -1).reshape(-1, 4)
        self.V.append(v.reshape(-1, 3))
        self.F.append(f + self.n)
        self.M.append(np.full(len(f), mat))
        self.T.append(np.repeat(tone, sides))
        self.G.append(np.full(k * sides, age))
        self.n += k * sides

    def arrays(self):
        return (np.concatenate(self.V), np.concatenate(self.F), np.concatenate(self.M),
                np.concatenate(self.T).astype(np.float32), np.concatenate(self.G).astype(np.float32))


def shoot(b, rng, base, d, length, needled, nlen, vigour, candle=False, depth=0):
    """Grow one shoot with its needles. Returns the tip point and direction."""
    up = np.array([0., 0., 1.])
    k = 10
    u = np.linspace(0, 1, k)
    bow = unit(rng.normal(0, 1, 3))
    axis = base + d[None, :] * (u[:, None] * length) + (u ** 2)[:, None] * (
        bow * .06 + up * .08) * length
    r0 = .0042 * vigour ** .5 * (1.2 if depth == 0 else .8)
    b.strand(axis, np.linspace(r0, r0 * .55, k), 5, 1, u * 0, 1.)
    tip = axis[-1]
    td = unit(axis[-1] - axis[-2])
    # Fascicles along the needled part, crowded towards the tip.
    start = 1 - needled
    # A fascicle every 7 mm or so: dense enough to read as a brush, open
    # enough that light reaches into the tuft.
    step = .0072 / max(length, .05)
    t = start + rng.uniform(0, step)
    i = 0
    while t < .985:
        j = min(int(t * (k - 1)), k - 2)
        f = t * (k - 1) - j
        p = axis[j] * (1 - f) + axis[j + 1] * f
        ad = unit(axis[j + 1] - axis[j])
        x, y = frame(ad)
        phi = i * GOLDEN + rng.normal(0, .2)
        out = x * np.cos(phi) + y * np.sin(phi)
        near_tip = np.clip((t - .82) / .18, 0, 1)
        # Needles shorten and stand up near the bud: the brush tip.
        L = nlen * rng.uniform(.82, 1.08) * (1 - .45 * near_tip ** 1.5)
        lean = rng.uniform(.62, .95) * (1 - .45 * near_tip)        # radians off the shoot
        age = (1 - (t - start) / max(needled, 1e-3))                 # 1 = oldest needles
        for n in range(3):
            spread = (n - 1) * .2 + rng.normal(0, .07)
            nd = unit(ad * np.cos(lean) + out * np.sin(lean) + np.cross(ad, out) * spread)
            droop = rng.uniform(-.03, .07)
            seg = np.linspace(0, 1, 6)
            curve = (nd[None, :] * seg[:, None] + (ad * .14 - up * droop)[None, :] * (seg ** 2)[:, None]) * L
            pts = p + curve
            w = .00072 * np.sqrt(np.clip(1.06 - seg, 0, 1)) + .00012
            b.strand(pts, w, 3, 0, seg, age, flat=1.6)
        t += step * rng.uniform(.75, 1.25)
        i += 1
    # The terminal bud.
    bl = rng.uniform(.014, .026) * (2.4 if candle else 1)
    bu = np.linspace(0, 1, 7)
    bud = tip + td[None, :] * bu[:, None] * bl
    bw = (.0045 if not candle else .006) * np.sin(np.clip(bu, .02, 1) * pi * .92) ** .6 + .0006
    b.strand(bud, bw, 6, 3 if candle else 2, bu, 0.)
    if candle:
        # New needles emerging along the candle, short and pale.
        for q in range(40):
            tt = rng.uniform(.1, .9)
            p = tip + td * tt * bl
            x, y = frame(td)
            phi = q * GOLDEN
            out = x * np.cos(phi) + y * np.sin(phi)
            nd = unit(td * 2.2 + out)
            seg = np.linspace(0, 1, 4)
            pts = p + nd[None, :] * seg[:, None] * rng.uniform(.012, .03)
            b.strand(pts, .0007 * (1.05 - seg) + .0001, 3, 0, seg, -.5)
    return tip, td


def tuft(index):
    """One of a fixed set of foliage sprays, deterministic per index.

    A spray is a branchlet of about three seasons: a leading shoot with
    whorls of side shoots where each season's growth began, needled on
    the last two to three years and bare behind."""
    rng = np.random.default_rng(np.random.SeedSequence([2949, 77, index]))
    b = Builder()
    up = np.array([0., 0., 1.])
    vigour = rng.uniform(.8, 1.15)
    candle = index % 4 == 3
    L = rng.uniform(.42, .62) * vigour
    nlen = rng.uniform(.11, .145)
    tip, td = shoot(b, rng, np.zeros(3), up, L, rng.uniform(.62, .72), nlen, vigour, candle)
    # Whorls of side shoots at the season boundaries and under the bud.
    for where, count in ((.42, (2, 3)), (.72, (2, 4)), (.98, (1, 3))):
        m = int(rng.integers(count[0], count[1] + 1))
        base = np.array([0., 0., 0.]) + up * L * where
        base = base + (where ** 2) * (L * .06) * unit(rng.normal(0, 1, 3)) * 0
        x, y = frame(up)
        phase = rng.uniform(0, 2 * pi)
        for j in range(m):
            phi = phase + 2 * pi * j / m + rng.normal(0, .35)
            out = x * np.cos(phi) + y * np.sin(phi)
            lean = rng.uniform(.75, 1.25) * (1.15 - .4 * where)
            d = unit(up * np.cos(lean) + out * np.sin(lean))
            ls = L * (1.05 - where) * rng.uniform(.55, .85) + .07
            shoot(b, rng, base, d, ls, rng.uniform(.75, .9), nlen * rng.uniform(.85, 1.), vigour * .75,
                  candle and rng.uniform() < .6, depth=1)
    return b.arrays()


PROTOTYPES = 8
