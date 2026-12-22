"""Leaf rosettes, shoots and capsules of Lophostemon confertus. NumPy only.

The species carries its leaves in pseudo-whorls of four to six, spread
nearly flat like a star, at the end of each season's growth unit; the next flush leaves the whorl as one to
three shoots, and woody bell-shaped capsules hang below older whorls.
Prototypes are built for a given tilt from vertical, with gravity applied
in world space, so that placing them only rotates them about world Z.
"""
from math import cos, pi, sin

import numpy as np

from tube import Builder, spline, tube, unit

UP = np.array([0., 0., 1.])
TWIG, LEAF, CAPSULE = 0, 1, 2


def rotate(v, axis, angle):
    """Rodrigues rotation of vectors v about a unit axis."""
    axis = unit(axis)
    v = np.asarray(v, float)
    return v * cos(angle) + np.cross(axis, v) * sin(angle) + np.outer(v @ axis, axis) * (1 - cos(angle)) \
        if v.ndim == 2 else v * cos(angle) + np.cross(axis, v) * sin(angle) + axis * (v @ axis) * (1 - cos(angle))


def leaf(b, base, direction, length, width, rng, age, droop, fold, twist=0., petiole=.022):
    """One elliptic leaf with an acuminate tip on a short petiole.

    UV runs across (0..1) and along (0..1) the blade; the shader draws the
    midrib and venation from it."""
    d0 = unit(direction)
    # Petiole: a short curved stalk, then the blade.
    side = np.cross(d0, UP)
    side = unit(side if np.linalg.norm(side) > 1e-3 else np.cross(d0, [1, 0, 0]))
    pet = [base + d0 * petiole * t + UP * .002 * sin(pi * t) for t in np.linspace(0, 1, 4)]
    pr = np.linspace(.0016, .0011, 4) * (length / .12) ** .5
    t = tube(np.array(pet), pr, 5)
    b.add(t['verts'], [t['quads']], TWIG, age=age, leafid=rng.random(), uv_v=np.zeros((len(t['verts']), 2)))
    start = pet[-1]
    NV, NU = 15, 7
    v = np.linspace(0, 1, NV)
    u = np.linspace(-1, 1, NU)
    # Midrib: starts along the petiole and arches down under its own weight.
    ang = droop * v ** 1.5
    axis = unit(np.cross(d0, UP)) if abs(d0 @ UP) < .999 else unit(np.cross(d0, [1, 0, 0]))
    dirs = np.array([rotate(d0, axis, a) for a in ang])
    pts = start + np.vstack([[0, 0, 0], np.cumsum((dirs[1:] + dirs[:-1]) * .5 * length / (NV - 1), 0)])
    # Lamina plane: mostly facing up, with a twist about the midrib.
    sides = []
    for dd in dirs:
        s = np.cross(dd, UP)
        s = unit(s if np.linalg.norm(s) > 1e-3 else side)
        sides.append(rotate(s, dd, twist))
    sides = np.array(sides)
    norms = unit(np.cross(sides, dirs))
    norms = np.where((norms @ UP)[:, None] < -.2, -norms, norms)
    # Elliptic-lanceolate outline: cuneate base, widest about 40 %, acuminate tip.
    p = np.log(.5) / np.log(.42)
    w = width * .5 * np.sin(pi * v ** p) ** .85 * (1 - .3 * np.clip((v - .72) / .28, 0, 1) ** 2)
    w[0] = width * .02
    wave = .0016 * np.sin(v[:, None] * 17 + rng.uniform(0, 6)) * u[None, :] ** 2
    V = (pts[:, None, :] + sides[:, None, :] * (u[None, :, None] * w[:, None, None])
         + norms[:, None, :] * ((fold * np.abs(u)[None, :] * w[:, None]
                                 - .12 * u[None, :] ** 4 * w[:, None] + wave))[:, :, None])
    i = np.arange(NV - 1)[:, None] * NU + np.arange(NU - 1)[None, :]
    quads = np.stack([i, i + 1, i + 1 + NU, i + NU], -1).reshape(-1, 4)
    uv = np.stack(np.broadcast_arrays((u[None, :] + 1) / 2, v[:, None]), -1).reshape(-1, 2)
    b.add(V.reshape(-1, 3), [quads], LEAF, age=age, leafid=rng.random(), uv_v=uv)


def rosette(b, node, axis, rng, count, size, age, spread, droop):
    """A pseudo-whorl of leaves around the end of a shoot."""
    ref = unit(np.cross(axis, UP)) if abs(axis @ UP) < .99 else np.array([1., 0, 0])
    phase = rng.uniform(0, 2 * pi)
    for k in range(count):
        az = phase + k * 2.40 + rng.normal(0, .25)
        radial_dir = rotate(ref, axis, az)
        el = spread * rng.uniform(.8, 1.2) + .12 * k / count
        d = unit(axis * cos(el) + radial_dir * sin(el))
        # Leaves on the lower side of a tilted shoot hang more.
        under = max(0., -(radial_dir @ UP))
        L = size * rng.uniform(.82, 1.15) * (1 - .15 * k / count)
        p = node + axis * .004 * k + radial_dir * .002
        leaf(b, p, d, L, L * rng.uniform(.3, .38), rng, age + rng.uniform(-.1, .1),
             droop * rng.uniform(.6, 1.3) + .4 * under, rng.uniform(.16, .3), rng.normal(0, .3))


def capsules(b, at, rng, n):
    """A cluster of woody, bell-shaped three-valved capsules on pedicels."""
    peduncle = unit(rng.normal(0, .4, 3) - UP * 1.2)
    hub = at + peduncle * .012
    t = tube(np.array([at, hub]), np.array([.0014, .0012]), 5)
    b.add(t['verts'], [t['quads']], TWIG, age=.8, leafid=0, uv_v=np.zeros((len(t['verts']), 2)))
    ripe = rng.uniform(0, 1)
    for k in range(n):
        d = unit(peduncle + .9 * np.array([cos(2.4 * k), sin(2.4 * k), 0]) + rng.normal(0, .15, 3))
        stalk_end = hub + d * rng.uniform(.006, .012)
        t = tube(np.array([hub, stalk_end]), np.array([.0009, .0008]), 4)
        b.add(t['verts'], [t['quads']], TWIG, age=.8, leafid=0, uv_v=np.zeros((len(t['verts']), 2)))
        # Lathe profile of the cup: narrow base, flared rim, three valves.
        z = np.array([0, .002, .005, .008, .0095, .0098, .0085])
        rr = np.array([.0012, .0032, .0046, .0052, .0054, .0036, .002])
        ax = unit(d + rng.normal(0, .2, 3))
        centers = stalk_end + ax[None, :] * z[:, None]

        def shape(a, s):
            return 1 + .07 * np.cos(3 * a)[None, :] * np.ones((len(s), 1))
        t = tube(centers, rr, 12, shape=shape, cap=True)
        b.add(t['verts'], [t['quads'], t['tris']], CAPSULE, age=ripe, leafid=rng.random(),
              uv_v=np.c_[t['angle'] / (2 * pi), t['arc'] / .0098])


def twig(b, pts, r0, r1, age):
    c, r = spline(pts, np.linspace(r0, r1, len(pts)), .012)
    t = tube(c, r, 6, cap=True)
    b.add(t['verts'], [t['quads'], t['tris']], TWIG, age=age, leafid=0,
          uv_v=np.c_[t['angle'] / (2 * pi), t['arc']])


def grow_unit(rng, start, axis, length, curve=.25):
    """Points of one growth unit, bending toward the light."""
    t = np.linspace(0, 1, 5)
    bendv = unit(UP - axis * (UP @ axis) + 1e-6) * curve * length
    return start + axis[None, :] * length * t[:, None] + bendv[None, :] * (t ** 2)[:, None] * .5


def whorl_dirs(rng, axis, n, spread):
    """Directions of shoots leaving a pseudo-whorl: the leader and laterals."""
    ref = unit(np.cross(axis, UP)) if abs(axis @ UP) < .99 else np.array([1., 0, 0])
    out = [unit(axis + rng.normal(0, .08, 3))]
    phase = rng.uniform(0, 2 * pi)
    for k in range(n - 1):
        rd = rotate(ref, axis, phase + 2 * pi * k / max(1, n - 1) + rng.normal(0, .3))
        el = spread * rng.uniform(.75, 1.2)
        out.append(unit(axis * cos(el) + rd * sin(el)))
    return out


def prototype(index, tilt, rng):
    """A small three-year shoot system, built for `tilt` radians from vertical.

    Two-year-old wood leaves the origin and ends in a whorl that has shed
    its leaves; one or two of last year's shoots carry darker whorls and the
    capsules; this year's flush ends in fresh rosettes. About 18 leaves, so
    that many of them together close the crown's outer shell. The base
    sits at the origin."""
    b = Builder()
    axis = unit([sin(tilt), 0, cos(tilt)])
    L0 = rng.uniform(.08, .14)
    old = grow_unit(rng, np.zeros(3), axis, L0, .15)
    twig(b, old, .0048, .0038, .9)
    n0 = old[-1]
    a0 = unit(old[-1] - old[-2])
    if rng.random() < .4:
        rosette(b, n0, a0, rng, int(rng.integers(1, 3)), .14, .9, 1.3, .6)
    for d1 in whorl_dirs(rng, a0, int(rng.choice([1, 2, 2])), .62):
        L1 = rng.uniform(.08, .15)
        p1 = grow_unit(rng, n0, d1, L1, .3)
        twig(b, p1, .0033, .0026, .6)
        n1 = p1[-1]
        a1 = unit(p1[-1] - p1[-2])
        rosette(b, n1, a1, rng, int(rng.integers(3, 6)), rng.uniform(.13, .16), .75, rng.uniform(1.15, 1.4), .5)
        if rng.random() < .35:
            capsules(b, p1[int(rng.integers(1, 3))], rng, int(rng.integers(3, 8)))
        for d2 in whorl_dirs(rng, a1, int(rng.choice([1, 1, 2])), .55):
            vig = rng.uniform(.7, 1.)
            L2 = rng.uniform(.05, .12) * vig
            p2 = grow_unit(rng, n1, d2, L2, .4)
            twig(b, p2, .0024, .0017, .15)
            end = p2[-1]
            ax = unit(p2[-1] - p2[-2])
            rosette(b, end, ax, rng, int(rng.integers(4, 7)), rng.uniform(.12, .15) * (.85 + .15 * vig),
                    .12, rng.uniform(1.0, 1.3), .3)
            bud = tube(np.array([end, end + ax * .007]), np.array([.0016, .0003]), 6)
            b.add(bud['verts'], [bud['quads']], TWIG, age=.1, leafid=0, uv_v=np.zeros((len(bud['verts']), 2)))
            if rng.random() < .3:
                q = p2[2]
                rd = rotate(unit(np.cross(ax, UP) + 1e-6), ax, rng.uniform(0, 2 * pi))
                L = rng.uniform(.09, .12)
                leaf(b, q, unit(ax + rd * 1.2), L, L * .33, rng, .3, .5, .2)
    return b


def tip_whorl(rng):
    """The end of a short temporary branch: a few centimetres of green
    shoot and one pseudo-whorl of leaves, sometimes a second, smaller one
    below it. Built pointing out along +X, rising a little."""
    b = Builder()
    axis = unit([1, 0, rng.uniform(.2, .7)])
    p = grow_unit(rng, np.zeros(3), axis, rng.uniform(.03, .06), .3)
    twig(b, p, .0026, .0018, .2)
    end = p[-1]
    ax = unit(p[-1] - p[-2])
    rosette(b, end, ax, rng, int(rng.integers(4, 7)), rng.uniform(.12, .15), .2, rng.uniform(1.05, 1.35), .35)
    if rng.random() < .4:
        rosette(b, p[2], ax, rng, int(rng.integers(2, 4)), rng.uniform(.1, .13), .6, 1.3, .5)
    return b


TILTS = (.15, .65, 1.15)   # radians from vertical
VARIANTS = 5
TIP_FIRST, TIP_VARIANTS = len(TILTS) * VARIANTS, 4


def prototypes(seed=11):
    """Every prototype, keyed by (tilt class, variant), then the leaf
    whorls of temporary branches. Fixed for the species."""
    out = []
    for ti, tilt in enumerate(TILTS):
        for k in range(VARIANTS):
            rng = np.random.default_rng([seed, ti, k])
            out.append(((ti, k), prototype(k, tilt, rng)))
    for k in range(TIP_VARIANTS):
        out.append((('tip', k), tip_whorl(np.random.default_rng([seed, 9, k]))))
    return out


_MESHES = {}


def meshes(seed=11):
    """Every prototype as arrays, for measuring without Blender: vertices,
    leaf quads, the vertices of leaves and of everything else, and the
    one-sided leaf area (m2)."""
    if seed not in _MESHES:
        out = []
        for _, b in prototypes(seed):
            V, polys, mats, _ = b.arrays()
            quads = np.concatenate([p[m == LEAF] for p, m in zip(polys, mats)
                                    if p.shape[1] == 4 and (m == LEAF).any()])
            leafv = np.unique(quads)
            other = np.setdiff1d(np.arange(len(V)), leafv)
            A, B, C, D = (V[quads[:, k]] for k in range(4))
            area = .5 * np.linalg.norm(np.cross(C - A, D - B), axis=1).sum()
            out.append(dict(V=V, quads=quads, leafv=leafv, other=other, area=float(area)))
        _MESHES[seed] = out
    return _MESHES[seed]


def leaf_area(seed=11):
    """Mean one-sided leaf area (m2) of the species' shoot systems."""
    return float(np.mean([m['area'] for m in meshes(seed)[:TIP_FIRST]]))


def litter_leaf(rng):
    """A fallen leaf, lying roughly flat with curled edges."""
    b = Builder()
    L = rng.uniform(.08, .14)
    leaf(b, np.zeros(3), unit([1, 0, .05]), L, L * .34, rng, 1.6 + rng.uniform(0, .4),
         rng.uniform(-.2, .3), rng.uniform(.1, .35), rng.normal(0, .2), petiole=.012)
    return b
