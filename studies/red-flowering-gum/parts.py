"""Shoot, flower and fruit prototypes for instancing. NumPy geometry only.

Each prototype grows along local +Z from the origin, where it meets its twig;
local +Y is roughly up when the instance is placed. Sizes follow the Euclid
description of Corymbia ficifolia: adult leaves 7-13 cm by 2.5-5 cm on
0.8-2 cm petioles; umbels of seven on 1.5-3.2 cm peduncles and 1.3-2.7 cm
pedicels; buds 1.2-1.8 cm; urceolate fruit 2-4.2 cm by 1.8-3 cm.

A part is a dict of arrays: v (n,3), f (m,4) quads (triangles repeat a
vertex), and per-vertex attributes.
"""
from functools import lru_cache
from math import pi

import numpy as np

from architecture import UP, rotate, unit
from wood import frames

X, Y, Z = np.eye(3)


class Part:
    def __init__(self, attrs=()):
        self.v, self.f, self.count = [], [], 0
        self.attrs = {k: [] for k in attrs}

    def arrays(self):
        out = dict(v=np.vstack(self.v), f=np.vstack(self.f))
        for k, a in self.attrs.items():
            out[k] = np.concatenate(a)
        return out


def put(target, v, f, **attrs):
    n = len(v)
    target.v.append(np.asarray(v, float))
    target.f.append(np.asarray(f, int) + target.count)
    for k in target.attrs:
        a = np.asarray(attrs.get(k, 0.), float)
        target.attrs[k].append(np.full(n, float(a)) if a.ndim == 0 else a)
    target.count += n


def strand(points, radii, sides):
    """A thin tube without UV, for stems, pedicels and stamens."""
    tan, nrm, bi = frames(points)
    a = np.arange(sides) * 2 * pi / sides
    v = points[:, None, :] + radii[:, None, None] * (np.cos(a)[None, :, None] * nrm[:, None, :] + np.sin(a)[None, :, None] * bi[:, None, :])
    k = len(points)
    idx = np.arange(k * sides).reshape(k, sides)
    nxt = np.roll(idx, -1, axis=1)
    f = np.stack((idx[:-1], nxt[:-1], nxt[1:], idx[1:]), axis=-1).reshape(-1, 4)
    # Close the far end.
    c = k * sides
    v = np.vstack((v.reshape(-1, 3), points[-1] + tan[-1] * radii[-1] * .6))
    last = idx[-1]
    f = np.vstack((f, np.stack((last, np.roll(last, -1), np.full(sides, c), np.full(sides, c)), -1)))
    along = np.r_[np.repeat(np.linspace(0, 1, k), sides), 1.]
    return v, f, along


def curve(start, direction, length, bend, n, rng=None, wobble=0.):
    """Points along a gently bending path. bend is a vector added per unit length."""
    p = [np.asarray(start, float)]
    d = unit(direction)
    step = length / (n - 1)
    for i in range(n - 1):
        if rng is not None and wobble:
            d = unit(d + rng.normal(0, wobble, 3))
        d = unit(d + np.asarray(bend) * step)
        p.append(p[-1] + d * step)
    return np.array(p)


def revolve(profile, sides, axis_points=None):
    """Surface of revolution about +Z from (r, z) pairs, bottom to top."""
    r, z = np.asarray(profile).T
    a = np.arange(sides) * 2 * pi / sides
    v = np.stack((r[:, None] * np.cos(a)[None, :], r[:, None] * np.sin(a)[None, :], np.broadcast_to(z[:, None], (len(r), sides))), -1).reshape(-1, 3)
    k = len(r)
    idx = np.arange(k * sides).reshape(k, sides)
    nxt = np.roll(idx, -1, axis=1)
    f = np.stack((idx[:-1], nxt[:-1], nxt[1:], idx[1:]), axis=-1).reshape(-1, 4)
    return v, f, np.repeat(np.linspace(0, 1, k), sides)


def place(v, origin, zaxis, yhint=Y):
    """Map local coordinates (+Z along zaxis) to a frame at origin."""
    z = unit(zaxis)
    x = np.cross(yhint, z)
    x = unit(x) if np.linalg.norm(x) > 1e-6 else unit(np.cross(X, z))
    y = np.cross(z, x)
    return origin + v @ np.stack((x, y, z))


# ---------------------------------------------------------------- leaves

def leaf_blade(L, W, rng, young=0.):
    """Broad-lanceolate blade along +X, normal +Z, widest at about 35%."""
    ns, nt = 16, 7
    s = np.linspace(0, 1, ns)
    t = np.linspace(-1, 1, nt)
    peak = rng.uniform(.3, .42)
    a = np.log(.5) / np.log(peak)
    h = (s ** (a * .55) * (1 - s) ** .85)
    h = h / h.max() * W / 2
    h[0] = W * .04                      # the blade narrows into the petiole
    S, T = np.meshgrid(s, t, indexing='ij')
    x = S * L
    y = T * h[:, None]
    fold = rng.uniform(.08, .2)          # V along the midrib
    arch = rng.uniform(.0, .5) + .3 * young
    z = fold * np.abs(y) - arch * (S * L) ** 2 / L + .012 * L * np.sin(S * 9 + T * 2) * np.abs(T) ** 2
    twist = rng.uniform(-.35, .35) * S
    y2 = y * np.cos(twist) - z * np.sin(twist)
    z2 = y * np.sin(twist) + z * np.cos(twist)
    v = np.stack((x, y2, z2), -1).reshape(-1, 3)
    idx = np.arange(ns * nt).reshape(ns, nt)
    f = np.stack((idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]), -1).reshape(-1, 4)
    uv = np.stack((S, (T + 1) / 2), -1).reshape(-1, 2)
    return v, f, uv


class Leafy(Part):
    """Shoots: wood strands and leaf blades in one mesh, told apart by 'leaf'."""

    def __init__(self):
        super().__init__(('leaf', 'u', 'w', 'tone', 'young', 'along'))

    def stem(self, pts, radii, sides=5, tone=0.):
        v, f, along = strand(pts, radii, sides)
        put(self, v, f, leaf=0., along=along, tone=tone)

    def leaf(self, base, direction, up, L, W, rng, young=0., tone=0.):
        """Petiole from base along direction, blade beyond, blade normal near up."""
        P = L * rng.uniform(.12, .2)
        d = unit(direction)
        pet = curve(base, d, P, -up * 1.5, 4)
        self.stem(pet, np.linspace(.0013, .0009, 4), 4, tone)
        v, f, uv = leaf_blade(L, W, rng, young)
        bd = unit(pet[-1] - pet[-2])
        side = unit(np.cross(up, bd)) if np.linalg.norm(np.cross(up, bd)) > 1e-6 else unit(np.cross(Y, bd))
        nrm = np.cross(bd, side)
        # Roll the blade a little: eucalypt leaves hang edge-on to varying degrees.
        roll = rng.uniform(-.9, .9)
        side, nrm = side * np.cos(roll) + nrm * np.sin(roll), -side * np.sin(roll) + nrm * np.cos(roll)
        w = pet[-1] + v @ np.stack((bd, side, nrm))
        put(self, w, f, leaf=1., u=uv[:, 0], w=uv[:, 1], tone=tone, young=young, along=1.)


def shoot(rng, juvenile=False, flowering=False):
    """A leafy terminal shoot, 20-45 cm, alternate leaves crowded toward the
    tip. A flowering shoot ends in a corymb held clear above its leaves, so
    its last stretch carries none."""
    p = Leafy()
    length = rng.uniform(.2, .42) * (.7 if juvenile else 1)
    bend = UP * 0 + Y * rng.uniform(.2, 1.2) - Z * rng.uniform(0, .6)
    pts = curve(np.zeros(3), Z, length, bend, 9, rng, .06)
    tone = rng.uniform(0, .9)
    p.stem(pts, np.linspace(.0042, .0016, 9), 5, tone)
    flush = rng.random() < .15
    branches = [(pts, length)]
    if rng.random() < .45:
        k = int(rng.integers(3, 6))
        d = rotate(unit(pts[k + 1] - pts[k]), Z, 0) + unit(np.r_[rng.normal(0, 1, 2), 0]) * .9
        side = curve(pts[k], d, length * rng.uniform(.45, .7), Y * .8 - Z * .3, 6, rng, .05)
        p.stem(side, np.linspace(.0028, .0014, 6), 5, tone)
        branches.append((side, length * .6))
    for b, (path, blen) in enumerate(branches):
        n = int(rng.integers(8, 15) * (1 if b == 0 else .6))
        top = .62 if flowering and b == 0 else 1.
        us = (np.sort(1 - (1 - rng.uniform(.0, 1, n)) ** 1.6) * .9 + .1) * top
        phase = rng.uniform(0, 2 * pi)
        seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
        for j, u in enumerate(us):
            s = u * seg[-1]
            i = min(np.searchsorted(seg, s) , len(path) - 1)
            i = max(i, 1)
            base = path[i - 1] + (path[i] - path[i - 1]) * ((s - seg[i - 1]) / max(seg[i] - seg[i - 1], 1e-9))
            axis = unit(path[i] - path[i - 1])
            ang = phase + j * 2.4 + rng.normal(0, .3)
            radial_dir = unit(np.cross(axis, X) * np.cos(ang) + np.cross(axis, np.cross(axis, X)) * np.sin(ang))
            spread = np.radians(rng.uniform(28, 62) * (1.15 - .5 * u))
            d = unit(axis * np.cos(spread) + radial_dir * np.sin(spread) - Y * rng.uniform(.0, .35))
            young = float(flush and u > .82) * rng.uniform(.6, 1) + (rng.uniform(0, .2) if u > .93 else 0)
            size = (1 - .45 * max(0, u - .75) / .25) * rng.uniform(.82, 1.12)
            if juvenile:
                L, W = rng.uniform(.06, .1) * size, rng.uniform(.04, .06) * size
            else:
                L, W = rng.uniform(.085, .13) * size, rng.uniform(.026, .045) * size
            p.leaf(base, d, Y, L, W, rng, young, tone + rng.normal(0, .15))
    out = p.arrays()
    out['tip'], out['tipdir'] = pts[-1], unit(pts[-1] - pts[-2])
    return out


# ---------------------------------------------------------------- flowers

class Bloom(Part):
    """Corymb parts told apart by 'part': 0 stalk, 1 hypanthium, 2 stamen,
    3 operculum, 4 style. 'along' runs 0 to 1 up stamens and stalks."""

    def __init__(self):
        super().__init__(('part', 'along', 'age', 'rand'))


def hypanthium(length, width, open_):
    """Obovoid cup; open ones end in a rim with a sunken disc."""
    z = np.linspace(0, 1, 12)
    r = width / 2 * np.sin(np.clip(z * 1.05, 0, 1) * pi * .62) ** .7
    r[0] = width * .09
    prof = list(zip(r, z * length))
    if open_:
        prof += [(width * .43, length * 1.01), (width * .3, length * .97), (width * .12, length * .95)]
    return prof


def flower(part, base, axis, rng, state, colour_age=0.):
    """state: 'open', 'bud' or 'spent'. Axis points away from the pedicel."""
    up = Y if abs(axis[1]) < .9 else X
    L = rng.uniform(.010, .013) if state != 'bud' else rng.uniform(.008, .011)
    W = rng.uniform(.006, .0078)
    if state == 'spent':
        L, W = L * 1.25, W * 1.35
    v, f, al = revolve(hypanthium(L, W, state != 'bud'), 14)
    put(part, place(v, base, axis, up), f, part=1., along=al, age=colour_age, rand=rng.random())
    top = base + unit(axis) * L
    if state == 'bud':
        # Operculum: a rounded, often beaked cap.
        h = rng.uniform(.004, .0075)
        z = np.linspace(0, 1, 9)
        r = W / 2 * np.sqrt(np.clip(1 - z ** 1.6, 0, 1)) * .98
        r[-1] = 0
        v, f, al = revolve(list(zip(r, z * h)), 14)
        put(part, place(v, top - unit(axis) * .0006, axis, up), f, part=3., along=al, age=colour_age, rand=rng.random())
        return
    n = int(rng.integers(85, 125)) if state == 'open' else int(rng.integers(0, 12))
    ax = unit(axis)
    e1 = unit(np.cross(ax, up))
    e2 = np.cross(ax, e1)
    rim = W * .42
    for k in range(n):
        a = rng.uniform(0, 2 * pi)
        ring = rng.uniform(.75, 1.)
        start = top + (e1 * np.cos(a) + e2 * np.sin(a)) * rim * ring
        tilt = np.radians(rng.uniform(20, 85) if state == 'open' else rng.uniform(90, 140))
        d = unit(ax * np.cos(tilt) + (e1 * np.cos(a) + e2 * np.sin(a)) * np.sin(tilt))
        ln = rng.uniform(.016, .024)
        pts = curve(start, d, ln, -ax * rng.uniform(5, 15) * (state == 'spent') + (e1 * np.cos(a) + e2 * np.sin(a)) * rng.uniform(0, 12), 4)
        rr = np.array([.00024, .00022, .0002, .00042])
        v, f, al = strand(pts, rr, 3)
        put(part, v, f, part=2., along=al, age=colour_age, rand=rng.random())
    if state == 'open':
        pts = curve(top, ax, rng.uniform(.016, .021), np.zeros(3), 3)
        v, f, al = strand(pts, np.array([.0004, .00035, .0005]), 4)
        put(part, v, f, part=4., along=al, age=colour_age, rand=rng.random())


def corymb(rng, mode='bloom'):
    """A terminal compound inflorescence of 2-7 seven-flowered umbels.
    mode: 'bloom' (mostly open), 'early' (buds with a few open), 'buds'."""
    part = Bloom()
    stem = curve(np.zeros(3), Z, rng.uniform(.05, .09) if mode == 'bloom' else rng.uniform(.03, .06), Y * 2, 4)
    v, f, al = strand(stem, np.linspace(.0035, .003, 4), 5)
    put(part, v, f, part=0., along=al)
    umbels = int(rng.integers(3, 8))
    top = stem[-1]
    open_share = {'bloom': rng.uniform(.6, .95), 'early': rng.uniform(.1, .35), 'buds': 0.}[mode]
    for u in range(umbels):
        a = 2 * pi * u / umbels + rng.uniform(-.4, .4)
        tilt = np.radians(rng.uniform(20, 60)) if umbels > 1 else 0.
        d = unit(Z * np.cos(tilt) + (X * np.cos(a) + Y * np.sin(a)) * np.sin(tilt))
        ped = curve(top, d, rng.uniform(.02, .038), -Z * 4 * np.sin(tilt), 4)
        v, f, al = strand(ped, np.linspace(.0022, .0016, 4), 5)
        put(part, v, f, part=0., along=al)
        e1 = unit(np.cross(d, Y if abs(d[1]) < .9 else X))
        e2 = np.cross(d, e1)
        for k in range(7):
            b = 2 * pi * k / 7 + rng.uniform(-.25, .25)
            spread = np.radians(rng.uniform(25, 65))
            pd = unit(d * np.cos(spread) + (e1 * np.cos(b) + e2 * np.sin(b)) * np.sin(spread))
            pedicel = curve(ped[-1], pd, rng.uniform(.016, .03), -d * 3 + (e1 * np.cos(b) + e2 * np.sin(b)) * 2, 4)
            v, f, al = strand(pedicel, np.linspace(.0011, .0009, 4), 4)
            put(part, v, f, part=0., along=al)
            r = rng.random()
            state = 'open' if r < open_share else ('spent' if r < open_share + .04 and mode == 'bloom' else 'bud')
            flower(part, pedicel[-1], unit(pedicel[-1] - pedicel[-2]), rng, state, rng.uniform(0, 1))
    return part.arrays()


# ---------------------------------------------------------------- fruit

def gumnut_profile(L, W, rng):
    """Urceolate capsule: tapered base, a body swollen below the middle, a
    narrow neck, a slightly flared thin rim, and the disc sunk inside."""
    neck = rng.uniform(.5, .6)                  # neck width / body width
    belly = rng.uniform(.34, .44)               # height of the widest point
    t = np.array([0, .06, .16, belly, belly + .18, .7, .8, .87, .93, .97])
    r = np.array([.12, .42, .78, 1., .9, .66, neck, neck * 1.02, neck * 1.12, neck * 1.12])
    s = np.linspace(0, .97, 22)
    prof = [(W / 2 * float(np.interp(z, t, r)), z * L) for z in s]
    rim = W / 2 * neck * 1.12
    prof += [(rim * .92, L * .985), (rim * .75, L * .96), (rim * .55, L * .88), (rim * .3, L * .83), (0, L * .81)]
    return prof


def nut_cluster(rng):
    """3-7 urn-shaped gumnuts hanging on pedicels from one peduncle."""
    part = Part(('part', 'along', 'ripe', 'rand'))
    ped = curve(np.zeros(3), Z, rng.uniform(.015, .032), Y * rng.uniform(-3, 3), 4)
    v, f, al = strand(ped, np.linspace(.0042, .0034, 4), 6)
    ripe = rng.uniform(0, 1) ** .5        # most clusters on a tree are old, kept for years
    put(part, v, f, part=0., along=al, ripe=ripe)
    n = int(rng.integers(3, 8))
    for k in range(n):
        b = 2 * pi * k / n + rng.uniform(-.3, .3)
        spread = np.radians(rng.uniform(20, 55))
        d = unit(Z * np.cos(spread) + (X * np.cos(b) + Y * np.sin(b)) * np.sin(spread))
        pedicel = curve(ped[-1], d, rng.uniform(.015, .027), Z * 6, 4)
        v, f, al = strand(pedicel, np.linspace(.0024, .0019, 4), 5)
        put(part, v, f, part=0., along=al, ripe=ripe)
        L = rng.uniform(.025, .04)
        W = L * rng.uniform(.68, .8)
        v, f, al = revolve(gumnut_profile(L, W, rng), 28)
        # Faint longitudinal ribbing.
        a = np.arctan2(v[:, 1], v[:, 0])
        v[:, :2] *= (1 + .018 * np.sin(5 * a) * np.sin(al * pi))[:, None]
        axis = unit(pedicel[-1] - pedicel[-2])
        put(part, place(v, pedicel[-1] - axis * .002, axis, Y), f, part=1., along=al, ripe=ripe + rng.normal(0, .1), rand=rng.random())
    return part.arrays()


# ---------------------------------------------------------------- sprays

LEAF_KEYS = ('leaf', 'u', 'w', 'tone', 'young', 'along')
BLOOM_KEYS = ('part', 'along', 'age', 'rand')


def moved(a, origin, zaxis, yhint=Y):
    b = dict(a)
    b['v'] = place(a['v'], origin, zaxis, yhint)
    return b


def merge(items):
    """Concatenate parts that share attribute keys."""
    out = dict(v=[], f=[])
    keys = [k for k in items[0] if k not in ('v', 'f', 'tip', 'tipdir')]
    for k in keys:
        out[k] = []
    n = 0
    for a in items:
        out['v'].append(a['v']); out['f'].append(a['f'] + n); n += len(a['v'])
        for k in keys:
            out[k].append(a[k])
    return {k: (np.vstack(v) if k in ('v', 'f') else np.concatenate(v)) for k, v in out.items()}


def spray(rng, mode='leafy'):
    """A branchlet carrying a terminal shoot and two to four laterals.
    mode 'flowering' puts corymbs on the shoot tips, 'budding' bud clusters.
    Returns (leafy part, bloom part or None)."""
    length = rng.uniform(.18, .38)
    axis = curve(np.zeros(3), Z, length, Y * rng.uniform(.3, 1.4), 7, rng, .05)
    wood = Leafy()
    wood.stem(axis, np.linspace(.0075, .0042, 7), 6, rng.uniform(0, 1))
    leafy, bloom = [wood.arrays()], []
    tips = []
    # Which shoots end in a corymb is settled first: those keep a bare tip.
    laterals = int(rng.integers(2, 5))
    share = {'leafy': 0., 'flowering': .85, 'budding': .4}[mode]
    flowers = [mode != 'leafy'] + [mode != 'leafy' and rng.random() <= share for _ in range(laterals)]
    t = shoot(rng, flowering=mode == 'flowering')
    end = unit(axis[-1] - axis[-2])
    leafy.append(moved(t, axis[-1], end))
    tips.append(t)
    phase = rng.uniform(0, 2 * pi)
    for k in range(laterals):
        u = .3 + .6 * (k + rng.uniform(0, .8)) / laterals
        i = min(int(u * 6), 5)
        base = axis[i] + (axis[i + 1] - axis[i]) * rng.uniform(0, 1)
        ax = unit(axis[i + 1] - axis[i])
        ang = phase + k * 2.5 + rng.normal(0, .3)
        side = unit(np.cross(ax, X) * np.cos(ang) + np.cross(ax, np.cross(ax, X)) * np.sin(ang))
        d = unit(ax * np.cos(.75) + side * np.sin(.75) + Y * rng.uniform(.1, .5))
        s = shoot(rng, flowering=mode == 'flowering' and flowers[k + 1])
        s['v'] = s['v'] * rng.uniform(.75, 1.)
        leafy.append(moved(s, base, d))
        tips.append(dict(s, base=base, d=d))
    if mode != 'leafy':
        for j, s in enumerate(tips):
            if not flowers[j]:
                continue
            # The shoot tip in spray coordinates.
            if j == 0:
                tip = place(s['tip'][None], axis[-1], end)[0]
                tdir = place(s['tipdir'][None], np.zeros(3), end)[0]
            else:
                tip = place(s['tip'][None] * 1., s['base'], s['d'])[0]
                tdir = place(s['tipdir'][None], np.zeros(3), s['d'])[0]
            c = corymb(rng, 'bloom' if mode == 'flowering' else 'buds')
            c['v'] = c['v'] * rng.uniform(1.0, 1.3)
            # Terminal: the corymb's dome stands above the shoot's leaves.
            up = unit(tdir + Y * 1.6)
            bloom.append(moved(c, tip + up * (.05 if mode == 'flowering' else .025), up))
    return merge(leafy), (merge(bloom) if bloom else None)


# ---------------------------------------------------------------- library

# Species-wide prototypes by kind, with fixed seeds: every tree shares the
# same leaves, flowers and fruit. Instances pick one by index in its group;
# a group lists its kinds' prototypes in this order.
PROTOTYPES = dict(leafy=12, flowering=10, budding=5, sprout=4, nuts=8)
GROUPS = dict(leafy='Sprays', flowering='Sprays', budding='Sprays', sprout='Sprouts', nuts='Gumnut clusters')


def group(name):
    """The (kind, index) of each prototype in a group, in pick order."""
    return [(k, i) for k, n in PROTOTYPES.items() if GROUPS[k] == name for i in range(n)]


@lru_cache(maxsize=None)
def prototype(kind, i):
    """(main part, bloom part or None) of one prototype."""
    r = np.random.default_rng([7300, list(PROTOTYPES).index(kind), i])
    if kind == 'sprout':
        return shoot(r, juvenile=True), None
    if kind == 'nuts':
        return nut_cluster(r), None
    return spray(r, kind)


@lru_cache(maxsize=None)
def outline(kind, i, sample=0):
    """Vertices on the prototype's outline: the one furthest along each of
    400 directions, plus `sample` vertices at random. Enough to find where
    a placed instance reaches to within a few millimetres."""
    v = np.vstack([a['v'] for a in prototype(kind, i) if a is not None])
    k = np.arange(400) + .5
    z = 1 - 2 * k / 400
    a = pi * (1 + 5 ** .5) * k
    dirs = np.column_stack((np.sqrt(1 - z * z) * np.cos(a), np.sqrt(1 - z * z) * np.sin(a), z))
    idx = np.unique(np.argmax(v @ dirs.T, axis=0))
    if sample:
        idx = np.union1d(idx, np.random.default_rng(i).choice(len(v), min(sample, len(v)), replace=False))
    return v[idx]
