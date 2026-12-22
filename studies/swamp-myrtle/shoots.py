"""Leafy shoot prototypes of the swamp myrtle. NumPy only.

Shoots grow in flushes. Each flush ends in a crowded, almost whorled cluster
of narrow, glossy, oblanceolate leaves, and the next flushes break from just
below that cluster, so a spray reads as a chain of leafy stars. A prototype
is built along +Z with its upper side toward +Y; the instancer turns +Z
along the twig and +Y toward the sky.
"""
from math import pi
import numpy as np

from skeleton import unit

GOLDEN = 2.39996


def frame(d, up):
    d = unit(d)
    x = unit(np.cross(up, d)) if abs(np.dot(unit(up), d)) < .999 else unit(np.cross([1., 0, 0], d))
    y = np.cross(d, x)
    return x, y, d


def rotate(v, axis, angle):
    axis = unit(axis)
    return (v * np.cos(angle) + np.cross(axis, v) * np.sin(angle)
            + axis * np.dot(axis, v) * (1 - np.cos(angle)))


def leaf(rng, length, ratio, arch, fold):
    """One blade with its petiole: axis +Y, upper side +Z.

    Returns vertices, quads, UVs and the length fraction of each vertex."""
    rows, cols = 13, 7
    petiole = .07 * length
    t = np.linspace(0, 1, rows)
    # Narrowly oblanceolate: widest above the middle, tapering in a long
    # wedge to the base, the apex short and obtuse to acute.
    w = t ** .9 * (1 - t) ** .72
    w = w / w.max()
    w = np.maximum(w, .015) * length * ratio / 2
    y = petiole + t * (length - petiole)
    y = np.r_[0, petiole * .6, y[1:]]
    w = np.r_[length * .012, length * .014, w[1:]]
    tt = np.r_[0, .02, t[1:]]
    x = np.linspace(-1, 1, cols)
    X = x[None, :] * w[:, None]
    Y = np.broadcast_to(y[:, None], X.shape).copy()
    # Folded along the midrib, arched toward the tip and slightly wavy.
    Z = fold * np.abs(X) * (1 - .6 * tt[:, None])
    Z -= arch * length * (tt[:, None] ** 2.1)
    Y -= arch * .25 * length * tt[:, None] ** 3
    Z += .006 * length * np.sin(tt[:, None] * rng.uniform(9, 14) + rng.uniform(0, 6)) * np.abs(x)[None, :]
    twist = rng.normal(0, .18)
    ang = twist * tt[:, None]
    X, Z = X * np.cos(ang) - Z * np.sin(ang), X * np.sin(ang) + Z * np.cos(ang)
    # Leaves curve sideways a little.
    X += rng.normal(0, .05) * length * tt[:, None] ** 2
    v = np.stack([X, Y, Z], -1).reshape(-1, 3)
    i = np.arange(len(y) - 1)[:, None] * cols + np.arange(cols - 1)[None, :]
    f = np.stack([i, i + 1, i + 1 + cols, i + cols], -1).reshape(-1, 4)
    uv = np.stack([np.broadcast_to((x[None, :] + 1) / 2, X.shape), np.broadcast_to(tt[:, None], X.shape)], -1)
    return v, f, uv.reshape(-1, 2), np.repeat(tt, cols)


class Builder:
    def __init__(self):
        self.v, self.f, self.uv, self.mat = [], [], [], []
        self.attr = {'leaf': [], 'age': [], 'along': [], 'flower': []}
        self.count = 0
        self.leaves = 0
        self.area = 0.

    def add(self, v, faces, uv, mat, **attr):
        """faces: an (n, k) array or a list of index arrays; uv per vertex."""
        faces = list(faces)
        self.v.append(v)
        self.f += [np.asarray(f) + self.count for f in faces]
        uv = np.zeros((len(v), 2)) if uv is None else uv
        self.uv += [uv[np.asarray(f)] for f in faces]
        self.mat.append(np.full(len(faces), mat))
        for k in self.attr:
            a = attr.get(k, 0.)
            self.attr[k].append(np.broadcast_to(np.asarray(a, float), (len(v),)))
        self.count += len(v)

    def add_poly(self, v, polys, mat, **attr):
        self.add(v, polys, None, mat, **attr)

    def tube(self, pts, rad, sides=5):
        pts = np.asarray(pts)
        tan = unit(np.gradient(pts, axis=0))
        ref = np.array([1., 0, 0]) if abs(tan[0, 0]) < .9 else np.array([0, 1., 0])
        ring = []
        for p, d, r in zip(pts, tan, rad):
            ref = unit(ref - np.dot(ref, d) * d)
            s = np.cross(d, ref)
            a = np.linspace(0, 2 * pi, sides, endpoint=False)
            ring.append(p + r * (np.cos(a)[:, None] * ref + np.sin(a)[:, None] * s))
        v = np.concatenate(ring)
        k = len(pts)
        i = np.arange(k - 1)[:, None] * sides + np.arange(sides)[None, :]
        j = np.where(np.arange(sides) == sides - 1, -(sides - 1), 1)[None, :] + i
        f = np.stack([i, j, j + sides, i + sides], -1).reshape(-1, 4)
        along = np.repeat(np.linspace(0, 1, k), sides)
        uv = np.stack([np.tile(np.linspace(0, 1, sides), k), along * 20], -1)
        self.add(v, f, uv, 1, along=along)

    def done(self):
        return (np.concatenate(self.v), self.f, np.concatenate(self.uv),
                np.concatenate(self.mat), {k: np.concatenate(a) for k, a in self.attr.items()})


def flush(b, rng, base, d, up, length, radius, depth, style, small):
    """One season's shoot: a stem with spiralled leaves crowded at its end."""
    k = 9
    bend = rng.normal(0, .12, 3) + up * rng.uniform(.05, .2)
    u = np.linspace(0, 1, k)[:, None]
    pts = base + (u * d + u ** 2 * bend) * length
    b.tube(pts, radius * np.linspace(1, .55, k))
    tan = unit(np.gradient(pts, axis=0))
    n = int(rng.integers(*style['leaves']))
    phase = rng.uniform(0, 2 * pi)
    # Bare at the base of older flushes: their first leaves have fallen.
    bare = style['bare'] if depth == 0 else rng.uniform(0, .2)
    for i in range(n):
        q = (i + rng.uniform(0, .6)) / n
        s = bare + (1 - bare) * (1 - (1 - q) ** 2.6)       # crowding toward the tip
        s = min(s, .985)
        j = s * (k - 1)
        j0 = int(j)
        p = pts[j0] + (pts[min(j0 + 1, k - 1)] - pts[j0]) * (j - j0)
        t = tan[j0]
        az = phase + i * GOLDEN
        x, y, _ = frame(t, up)
        radial = np.cos(az) * x + np.sin(az) * y
        # Lower leaves spread widely, the terminal ones point forward.
        elev = np.radians(np.interp(s, [0, .7, 1], [72, 58, 24]) + rng.normal(0, 9))
        ax = unit(np.cos(elev) * t + np.sin(elev) * radial)
        # Upper surface faces the shoot's apex, turned partway to the light.
        nrm = unit(np.cross(np.cross(ax, t), ax))
        if np.dot(nrm, t) < 0:
            nrm = -nrm
        nrm = unit(nrm + up * style['light'] + rng.normal(0, .25, 3))
        nrm = unit(nrm - np.dot(nrm, ax) * ax)
        side = np.cross(nrm, ax)
        size = style['size'] * rng.uniform(.78, 1.18) * np.interp(s, [0, .8, 1], [1, 1, .62]) * small
        young = depth >= style['young_depth'] and s > .82
        age = rng.uniform(0, .25) if young else (rng.uniform(.45, .7) if rng.random() > style['old'] else rng.uniform(.88, 1))
        if young:
            size *= .7
        lv, lf, luv, along = leaf(rng, size, style['ratio'] * rng.uniform(.85, 1.15),
                                  arch=rng.uniform(.05, .2) + .08 * (1 - s), fold=rng.uniform(.12, .32))
        world = p + lv[:, 0:1] * side + lv[:, 1:2] * ax + lv[:, 2:3] * nrm
        b.add(world, lf, luv, 0, leaf=rng.random(), age=age, along=along)
        b.leaves += 1
        q = world[lf]
        b.area += .5 * np.linalg.norm(np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1]), axis=1).sum()
    if style.get('bloom', 0) and depth == 2 and rng.random() < style['bloom']:
        for _ in range(int(rng.integers(1, 4))):
            j = int(rng.integers(k - 3, k - 1))
            cyme(b, rng, pts[j], tan[j], up)
    return pts[-1], tan[-1], pts, tan


def blossom(b, rng, c, n, size, open_):
    """A flower with five rounded petals and a stamen tuft, or a round bud."""
    x, y, _ = frame(n, n + np.array([.3, .2, .1]))
    if not open_:
        a = np.linspace(0, 2 * pi, 6, endpoint=False)
        ring = c + n * size * .25 + size * .32 * (np.cos(a)[:, None] * x + np.sin(a)[:, None] * y)
        v = np.vstack([c, ring, c + n * size * .62])
        tri = [np.array([0, 1 + i, 1 + (i + 1) % 6]) for i in range(6)] + \
              [np.array([7, 1 + (i + 1) % 6, 1 + i]) for i in range(6)]
        b.add_poly(v, tri, 2, flower=.25)
        return
    rot = rng.uniform(0, 2 * pi)
    polys, verts = [], [c + n * size * .05]
    for p in range(5):
        a = rot + p * 2 * pi / 5
        r = np.cos(a) * x + np.sin(a) * y
        s = np.cos(a + pi / 2) * x + np.sin(a + pi / 2) * y
        base = len(verts)
        verts += [c + r * size * .12 + n * size * .05,
                  c + r * size * .42 + s * size * .2 + n * size * .12,
                  c + r * size * .58 + n * size * .2,
                  c + r * size * .42 - s * size * .2 + n * size * .12]
        polys.append(np.array([base, base + 1, base + 2, base + 3]))
    b.add_poly(np.array(verts), polys, 2, flower=1.)
    # Stamens: a small raised tuft.
    a = np.linspace(0, 2 * pi, 8, endpoint=False)
    ring = c + n * size * .2 + size * .2 * (np.cos(a)[:, None] * x + np.sin(a)[:, None] * y)
    v = np.vstack([c + n * size * .08, ring])
    b.add_poly(v, [np.array([0, 1 + (i + 1) % 8, 1 + i]) for i in range(8)], 2, flower=.6)


def cyme(b, rng, p, t, up):
    """An axillary cluster of small yellow flowers and buds."""
    side = unit(np.cross(t, rng.normal(size=3)))
    d = unit(t + side * rng.uniform(.6, 1.1) + up * .2)
    L = rng.uniform(.015, .03)
    stalk = np.array([p, p + d * L * .5, p + d * L])
    b.tube(stalk, np.array([.0009, .0008, .0007]), 4)
    for _ in range(int(rng.integers(4, 11))):
        dd = unit(d + rng.normal(0, .55, 3))
        q = stalk[-1] + dd * rng.uniform(.006, .016)
        b.tube(np.array([stalk[-1], q]), np.array([.0005, .0004]), 3)
        blossom(b, rng, q, unit(dd + up * .3), rng.uniform(.011, .015), rng.random() < .6)


def shoot(index, style):
    """A spray of up to three generations of flushes."""
    rng = np.random.default_rng([7703, index])
    b = Builder()
    up = np.array([0., 1, 0])
    L = style['length'] * rng.uniform(.85, 1.2)
    tip, d, pts, tan = flush(b, rng, np.zeros(3), np.array([0, .15, 1.]), up, L, .0019, 0, style, 1)
    gens = [(pts, tan, L, .0019, 1)]
    for depth in (1, 2):
        nxt = []
        for pts, tan, L, rad, scale in gens:
            n = int(rng.choice(style['branching'][depth - 1]))
            az0 = rng.uniform(0, 2 * pi)
            for c in range(n):
                # New flushes break from buds just below the leaf cluster.
                j = len(pts) - 1 - int(rng.integers(0, 3))
                x, y, t = frame(tan[j], up)
                az = az0 + c * 2 * pi / max(n, 1) + rng.normal(0, .4)
                spread = rng.uniform(.3, .75) if n > 1 else rng.uniform(.05, .3)
                dd = unit(t * np.cos(spread) + np.sin(spread) * (np.cos(az) * x + np.sin(az) * y) + up * .1)
                L2 = L * rng.uniform(.6, .95)
                tip2, d2, p2, t2 = flush(b, rng, pts[j], dd, up, L2, rad * .8, depth, style, scale * .95)
                nxt.append((p2, t2, L2, rad * .8, scale * .95))
        gens = nxt
    v, f, uv, mat, attr = b.done()
    return dict(verts=v, faces=f, uv=uv, material=mat, attr=attr, leaves=b.leaves, leaf_area=b.area)


STYLES = [
    # Mature sprays: long glossy leaves, a few aged ones.
    dict(length=.17, leaves=(10, 15), size=.085, ratio=.2, bare=.3, light=.55, old=.012,
         young_depth=9, branching=([1, 1, 2], [0, 1])),
    # Vigorous outer sprays with a bronze new flush at the tips.
    dict(length=.2, leaves=(10, 16), size=.09, ratio=.19, bare=.25, light=.6, old=.006,
         young_depth=2, branching=([1, 2, 2], [0, 1, 1])),
    # Compact interior sprays with smaller leaves.
    dict(length=.12, leaves=(8, 12), size=.075, ratio=.21, bare=.4, light=.45, old=.02,
         young_depth=9, branching=([1, 1], [0, 0, 1])),
]


def prototypes(count=12, bloom=0.):
    """bloom: the chance that a terminal flush carries flower clusters."""
    return [shoot(i, dict(STYLES[i % len(STYLES)], bloom=bloom)) for i in range(count)]


if __name__ == '__main__':
    for i, p in enumerate(prototypes()):
        print(i, len(p['verts']), len(p['faces']), p['leaves'])
