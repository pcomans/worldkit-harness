"""Blackwood shoot prototypes: twigs carrying phyllodes. Pure NumPy.

A mature blackwood has no true leaves. Each "leaf" is a phyllode, a
flattened leaf stalk: narrowly elliptic, gently sickle-curved, 6-11 cm long
and 0.8-1.6 cm wide, with three to five fine parallel veins. Phyllodes are
held edge-on, their blades in the plane of the shoot. Juvenile sprouts carry
feathery bipinnate leaves instead, often with a few phyllodes.

Each prototype is a spray grown along +Z from the origin. Faces are quads.
Every vertex carries `age` (0 a new pale tip, 1 mature), `shade` (a random
tone per phyllode) and `vein` UVs: u along the blade, v across it.
"""
from math import pi

import numpy as np

UP = np.array([0., 0., 1.])
PROTOTYPES, JUVENILE = 10, 2     # adult shoot systems and juvenile sprouts


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def frame(d):
    d = unit(d)
    a = np.array([1., 0, 0]) if abs(d[0]) < .9 else np.array([0, 1., 0])
    x = unit(np.cross(a, d))
    return x, np.cross(d, x)


class Mesh:
    """Quads with per-vertex attributes and a material slot per face."""

    def __init__(self):
        self.v, self.f, self.slot = [], [], []
        self.attr = {'age': [], 'shade': [], 'uv': []}
        self.n = 0

    def add(self, verts, faces, slot, age, shade, uv):
        verts = np.asarray(verts, float).reshape(-1, 3)
        k = len(verts)
        self.v.append(verts)
        self.f.append(np.asarray(faces) + self.n)
        self.slot.append(np.full(len(faces), slot))
        self.attr['age'].append(np.broadcast_to(age, (k,)).astype(float))
        self.attr['shade'].append(np.broadcast_to(shade, (k,)).astype(float))
        self.attr['uv'].append(np.asarray(uv, float).reshape(k, 2))
        self.n += k

    def arrays(self):
        out = dict(verts=np.concatenate(self.v), faces=np.concatenate(self.f),
                   slot=np.concatenate(self.slot))
        for k, v in self.attr.items():
            out[k] = np.concatenate(v)
        return out


def tube(mesh, pts, rad, sides, age, slot=1):
    pts = np.asarray(pts, float)
    tan = unit(np.gradient(pts, axis=0))
    x, _ = frame(tan[0])
    rings = []
    for d in tan:
        x = unit(x - np.dot(x, d) * d)
        y = np.cross(d, x)
        a = np.arange(sides) * 2 * pi / sides
        rings.append(np.cos(a)[:, None] * x + np.sin(a)[:, None] * y)
    rings = np.array(rings)
    verts = pts[:, None, :] + rings * np.asarray(rad)[:, None, None]
    i = np.arange((len(pts) - 1) * sides)
    nxt = np.where(i % sides == sides - 1, i + 1 - sides, i + 1)
    faces = np.stack((i, nxt, nxt + sides, i + sides), -1)
    uv = np.stack(np.meshgrid(np.arange(sides) / sides, np.linspace(0, 1, len(pts))), -1)
    mesh.add(verts.reshape(-1, 3), faces, slot, age, 0., uv.reshape(-1, 2))


def phyllode(mesh, base, d, width_dir, length, width, curve, age, shade, rng):
    """One blade: 9 stations along, 3 across, folded slightly at the midrib."""
    d = unit(d)
    w = unit(width_dir - np.dot(width_dir, d) * d)
    nrm = np.cross(d, w)
    t = np.linspace(0, 1, 9)
    # Narrow at the base, widest past the middle, a blunt rounded tip.
    prof = t ** .55 * (1 - t) ** .32
    prof = prof / prof.max()
    prof[-1] = .08
    mid = (curve * t ** 2 * length)[:, None] * w            # sickle curve
    arch = (length * rng.uniform(.03, .09) * np.sin(pi * t))[:, None] * nrm
    droop = (length * rng.uniform(-.08, .12) * t ** 2)[:, None] * nrm
    spine = base + t[:, None] * length * d + mid + arch + droop
    s = np.array([-1., 0., 1.])
    fold = rng.uniform(.06, .16)
    half = (prof * width / 2)[:, None, None]
    verts = (spine[:, None, :] + half * s[None, :, None] * w
             + (half * np.abs(s)[None, :, None] * fold) * nrm)
    # A slight twist along the blade.
    i = np.arange(8)[:, None] * 3 + np.arange(2)[None, :]
    faces = np.stack((i, i + 1, i + 4, i + 3), -1).reshape(-1, 4)
    uv = np.stack(np.meshgrid((s + 1) / 2, t), -1).reshape(-1, 2)[:, ::-1]
    mesh.add(verts.reshape(-1, 3), faces, 0, age, shade, uv)


def spray(index, juvenile=False):
    """A compact shoot system about 0.32-0.46 m long: a leader, 5-8 side
    shoots and their own side shoots, leafy almost to the base."""
    rng = np.random.default_rng(9137 + 101 * index + (5000 if juvenile else 0))
    mesh = Mesh()
    length = rng.uniform(.32, .46)
    axes = []

    def axis(origin, direction, L, r0, depth):
        n = max(4, int(L / .03))
        pts = [origin]
        d = unit(direction)
        side = frame(d)[0]
        for i in range(n):
            # Acacia shoots zig-zag a little at each node.
            zig = side * (.12 if i % 2 else -.12)
            d = unit(d + zig * .6 + rng.normal(0, .05, 3) + UP * .03 - d * 0)
            pts.append(pts[-1] + d * L / n)
        pts = np.array(pts)
        rad = np.linspace(r0, r0 * .35, len(pts))
        tube(mesh, pts, rad, 5 if depth == 0 else 4, 1.)
        axes.append((pts, depth, L))
        return pts

    def branch(pts, depth, L, count, r0):
        for j in range(count):
            u = rng.uniform(.04, .7)
            k = int(u * (len(pts) - 1))
            az = j * 2.4 + rng.uniform(-.5, .5)
            tan = pts[min(k + 1, len(pts) - 1)] - pts[k]
            x, y = frame(tan)
            d = unit(unit(tan) + (np.cos(az) * x + np.sin(az) * y) * rng.uniform(.7, 1.5))
            sub = axis(pts[k], d, L * rng.uniform(.4, .7) * (1 - .4 * u), r0, depth)
            if depth == 1 and L > .2:
                branch(sub, 2, L * .5, int(rng.integers(1, 4)), r0 * .7)

    main = axis(np.zeros(3), UP + rng.normal(0, .08, 3), length, .0034, 0)
    branch(main, 1, length, int(rng.integers(5, 9)), .0024)

    for pts, depth, L in axes:
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        arc = np.r_[0, np.cumsum(seg)]
        total = arc[-1]
        # Phyllodes from about a fifth of the way out; older ones have fallen.
        s = total * rng.uniform(.02, .08) if depth == 0 else total * rng.uniform(0, .1)
        phase = rng.uniform(0, 2 * pi)
        n = 0
        while s < total:
            u = s / total
            k = min(int(np.searchsorted(arc, s)), len(pts) - 1)
            p = pts[k]
            d = unit(pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)])
            x, y = frame(d)
            n += 1
            az = phase + n * 2.4 + rng.normal(0, .25)
            out = np.cos(az) * x + np.sin(az) * y
            if juvenile and rng.random() < .75:
                bipinnate(mesh, p, unit(d * .5 + out), rng, u)
            else:
                tip = u > .86
                ang = rng.uniform(.35, .85) * (.6 if tip else 1)
                ld = unit(d * np.cos(ang) + out * np.sin(ang))
                # Blade edge-on: its width lies near the shoot's own plane.
                wdir = unit(d + rng.normal(0, .55, 3))
                size = (.55 + .45 * np.sin(pi * min(1, u * 1.15))) * rng.uniform(.82, 1.18)
                if tip:
                    size *= rng.uniform(.3, .7)
                L = .088 * size
                Wd = L * rng.uniform(.15, .24)
                age = np.clip((1 - u) * 6 - .2, 0, 1) if u > .8 else 1.
                curve = rng.uniform(.06, .22) * rng.choice([-1, 1])
                phyllode(mesh, p, ld, wdir, L, Wd, curve, age, rng.random(), rng)
            s += rng.uniform(.01, .02) * (1.3 - .6 * u)
    # Seed pods, late summer into autumn: a few clusters of coiled,
    # red-brown legumes on about half the shoot systems.
    if not juvenile and index % 2 == 0:
        # Clusters stand out from the outer end of the shoot, past its
        # phyllodes, where they show on the crown's surface.
        outer = [ax for ax in axes if ax[1] < 2]
        for j in range(int(rng.integers(2, 5))):
            pts, depth, L = outer[0] if j == 0 else outer[int(rng.integers(len(outer)))]
            k = int(rng.uniform(.75, .98) * (len(pts) - 1))
            d = unit(pts[min(k + 1, len(pts) - 1)] - pts[k])
            x, y = frame(d)
            for i in range(int(rng.integers(2, 6))):
                a = rng.uniform(0, 2 * pi)
                hang = unit(np.cos(a) * x + np.sin(a) * y + d * .5)
                pod(mesh, pts[k], hang, rng)
    return mesh.arrays()


def pod(mesh, base, d, rng):
    """A flat brown legume, 7-13 cm by 6-9 mm, twisted and coiled one to two
    turns. About half have split open: their black seeds hang from the pod,
    each circled by its folded pink-red stalk (funicle), blackwood's field
    mark."""
    L = rng.uniform(.07, .13)
    w = rng.uniform(.006, .009)
    x, y = frame(d)
    t = np.linspace(0, 1, 20)
    turns = rng.uniform(.8, 2.)
    coil = rng.uniform(.006, .014)
    ang = 2 * pi * turns * t + rng.uniform(0, 2 * pi)
    centre = base + d[None] * (L * .75 * t)[:, None] + coil * (np.cos(ang)[:, None] * x + np.sin(ang)[:, None] * y) * np.minimum(1, t * 4)[:, None]
    twist = ang * .8
    wd = np.cos(twist)[:, None] * x + np.sin(twist)[:, None] * y
    # Constrictions between seeds.
    width = w * (.75 + .25 * np.abs(np.sin(t * pi * 7))) * np.minimum(1, t * 8) * np.minimum(1, (1 - t) * 8 + .2)
    verts = np.stack([centre - wd * width[:, None] / 2, centre + wd * width[:, None] / 2], 1)
    i = np.arange(19) * 2
    faces = np.stack((i, i + 1, i + 3, i + 2), -1)
    uv = np.stack(np.meshgrid([0., 1.], t), -1).reshape(-1, 2)[:, ::-1]
    mesh.add(verts.reshape(-1, 3), faces, 2, 1., rng.random(), uv)
    if rng.random() < .5:
        return
    for k in rng.choice(np.arange(3, 18), int(rng.integers(3, 6)), replace=False):
        # A seed, 4-5 mm, hanging just off the pod's edge on its funicle.
        e = wd[k] * rng.choice([-1, 1])
        hang = unit(e + UP * -.6 + rng.normal(0, .3, 3))
        c = centre[k] + e * width[k] * .5 + hang * .005
        sl = rng.uniform(.0042, .005)
        ax = np.array([c - hang * sl / 2 + hang * sl * v for v in np.linspace(0, 1, 6)])
        tube(mesh, ax, sl * .36 * np.sin(np.linspace(.05, pi - .05, 6)) ** .7, 6, 1., slot=3)
        # The funicle folds twice around the seed's rim.
        fx, fy = frame(hang)
        a = np.linspace(0, 2 * pi * 1.6, 18)
        ring = c + (np.cos(a)[:, None] * fx + np.sin(a)[:, None] * hang[None]) * sl * .55 \
            + fy[None] * (sl * .12 * np.linspace(-1, 1, 18))[:, None]
        ring = np.vstack([centre[k] + e * width[k] * .5, ring])
        tube(mesh, ring, np.full(len(ring), .0008), 4, 1., slot=4)


def bipinnate(mesh, base, d, rng, u):
    """A juvenile feathery leaf: 2-4 pinna pairs of small leaflets."""
    L = rng.uniform(.06, .11)
    x, y = frame(d)
    rachis = base + np.linspace(0, 1, 6)[:, None] * L * d
    tube(mesh, rachis, np.full(6, .0007), 3, .6)
    pairs = int(rng.integers(2, 5))
    for j in range(pairs):
        q = rachis[1 + int(j * 4 / pairs)]
        for side in (-1, 1):
            pd = unit(d * .45 + x * side)
            pl = L * rng.uniform(.5, .8)
            for k in range(1, 11):
                c = q + pd * pl * k / 11
                for s2 in (-1, 1):
                    ld = unit(pd * .3 + np.cross(pd, y) * s2)
                    phyllode(mesh, c, ld, y, .0075, .0026, 0., .55, rng.random(), rng)
