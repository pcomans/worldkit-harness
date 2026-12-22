"""Leaf prototypes and where the leaves go. Pure NumPy.

A magnolia leaf is thick, elliptic and glossy, 12-20 cm long, on a stout
felted petiole. Leaves crowd toward the end of each shoot in a loose
pseudo-whorl (the current flush) and stand more sparsely, older and lower,
along the flush before it. Upper faces turn to the sky; from below one sees
the rust-felted undersides.

Prototype space: petiole base at the origin, blade along +Y, upper face
+Z. The blade is one unit long; an instance's scale is its length in metres.
"""
from math import pi

import numpy as np

from growth import UP, clearance, unit

PETIOLE = .13
# Leaves per shoot: this year's flush, last year's, the year before's
# (low, high exclusive), at a typical shoot density. A crown with more or
# fewer shoots over its footprint carries fewer or more leaves on each, so
# that its leaf area comes to about LAI times its footprint. The estimate
# below runs high, so LAI is set for measure.crown to read about 5.
FLUSH = ((8, 13), (4, 8), (2, 5))
LAI = 4.2
LEAF_AREA = .33          # one-sided blade area per squared length, measured


def leaf(rng):
    """One leaf: (vertices, quads, uv, part). uv runs across (-1..1) and
    along (0..1) the blade; part is 0 for blade, 1 for petiole."""
    u = rng.uniform
    width = u(.36, .47)                    # blade width / length
    widest = u(.45, .58)                   # where it is widest
    fold = u(.07, .16)                     # V of the sunken midrib
    roll = u(.02, .07)                     # margins rolled under
    arch = u(.05, .22)                     # blade curving down to the tip
    twist = u(-.35, .35)
    wave = u(0, .018)
    lift = u(.0, .25)                      # petiole angle up out of plane
    nv, nu = 22, 11
    v = np.linspace(0, 1, nv)
    # Broad elliptic outline (a superellipse), a cuneate base and a short
    # blunt point.
    s = np.where(v < widest, v / widest * .5, .5 + (v - widest) / (1 - widest) * .5)
    pw = u(2.0, 2.6)
    half = .5 * width * np.clip(1 - np.abs(2*s - 1)**pw, 0, 1)**(1/pw)
    half *= 1 - .3*np.clip((v - .86)/.14, 0, 1)**1.5
    half *= .55 + .45*np.clip(v/.2, 0, 1)**.7
    half[0] = .012
    half[-1] = 0.
    uu = np.linspace(-1, 1, nu)
    U, V = np.meshgrid(uu, v)
    x = U * half[:, None]
    y = PETIOLE + V
    a = np.abs(U)
    z = fold * a * half[:, None] * 2 - roll * a**6 * width
    z += wave * np.sin(V * u(9, 15) + u(0, 6)) * a**2
    # Arch the blade along its length, then twist it.
    ang = arch * V**1.6 * 2.2 + lift * (1 - V)**3 * .3
    yy = PETIOLE + np.sin(ang) * 0 + (y - PETIOLE)
    z = z - (V**2) * arch
    t = twist * V
    x, z = x*np.cos(t) - z*np.sin(t), x*np.sin(t) + z*np.cos(t)
    verts = np.stack([x, yy, z + lift*.06*(1 - V)], -1).reshape(-1, 3)
    idx = np.arange(nv*nu).reshape(nv, nu)
    quads = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    uv = np.stack([U, V], -1).reshape(-1, 2)
    part = np.zeros(len(verts))
    # Petiole: a short tapered cylinder into the blade base.
    k, m = 6, 4
    ring = np.linspace(0, 2*pi, k, endpoint=False)
    pv = []
    for j in range(m):
        yj = PETIOLE * j / (m - 1) * 1.05
        r = .016 * (1 - .25*j/(m - 1))
        zj = lift * .06 * (1 - j/(m - 1))**2 if lift else 0
        pv.append(np.stack([r*np.cos(ring), np.full(k, yj), zj + r*np.sin(ring)], -1))
    pv = np.concatenate(pv)
    pidx = np.arange(k*m).reshape(m, k) + len(verts)
    pq = np.stack([pidx[:-1], np.roll(pidx[:-1], -1, 1), np.roll(pidx[1:], -1, 1), pidx[1:]], -1).reshape(-1, 4)
    verts = np.vstack([verts, pv])
    quads = np.vstack([quads, pq])
    uv = np.vstack([uv, np.stack([np.tile(ring/pi - 1, m), np.repeat(np.linspace(-.1, 0, m), k)], -1)])
    part = np.r_[part, np.ones(len(pv))]
    return verts, quads, uv, part


def hull_area(xy):
    """Area of the convex hull of 2D points."""
    pts = sorted(set(map(tuple, np.round(xy, 3))))
    cross = lambda o, a, b: (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    h = np.array(lo[:-1] + up[:-1])
    return .5*abs(h[:, 0] @ np.roll(h[:, 1], 1) - h[:, 1] @ np.roll(h[:, 0], 1))


def basis(a):
    """Two unit vectors perpendicular to each row of a."""
    ref = np.where(np.abs(a[:, 2:3]) < .9, UP, np.array([1., 0, 0]))
    b1 = unit(np.cross(a, ref))
    return b1, np.cross(a, b1)


def euler_xyz(m):
    """Blender XYZ Euler angles of rotation matrices (n, 3, 3)."""
    ry = -np.arcsin(np.clip(m[:, 2, 0], -1, 1))
    rx = np.arctan2(m[:, 2, 1], m[:, 2, 2])
    rz = np.arctan2(m[:, 1, 0], m[:, 0, 0])
    return np.stack([rx, ry, rz], -1)


def place(tree, rng, prototypes, size=(.13, .2), shoot=.11):
    """Leaf instances for every shoot tip.

    Returns positions, Euler rotations, scales, prototype index, age (0 new
    to 1 old) and tone (per-leaf colour jitter, with a few yellowing), and
    the shoot extensions the wood mesh draws through the leaves."""
    pos, parent, tips = tree['pos'], tree['parent'], tree['tips']
    size = np.array(size) * tree['params'].get('leaf_size', 1.)
    a = unit(pos[tips] - pos[parent[tips]])
    a = unit(a + UP*.35)
    n = len(tips)
    ext = shoot * rng.uniform(.7, 1.3, n)
    shoots = (pos[tips], a, ext)
    P, D, N, S, A = [], [], [], [], []
    # Leaves stay about two years: this year's flush at the tip, last
    # year's along the shoot behind it, and the year before's further back.
    grand = parent[parent[tips]]
    # Vigour: scale the leaves per shoot to the crown's footprint (the
    # hull of its shoot tips, grown by a leaf's reach all round).
    tip_xy = pos[tips][:, :2]
    reach = .3
    foot = hull_area(tip_xy) + reach*2*np.sqrt(pi*hull_area(tip_xy)) + pi*reach**2
    per = sum(.5*(lo + hi - 1) for lo, hi in FLUSH)
    leaf = LEAF_AREA * (np.mean(size)*1.)**2
    vigour = np.clip(LAI*foot / (n*per*leaf), .45, 1.6)
    # The rust undersides show in patches: where the wind has turned a
    # few neighbouring shoots' leaves over, and a little on new growth;
    # not sprinkled evenly over the crown.
    waves = rng.normal(0, 1, (3, 3)) * 3.
    field = np.sin(pos[tips] @ waves.T + rng.uniform(0, 2*pi, 3)).sum(1)
    turned = field > np.quantile(field, .96)
    for flush in (0, 1, 2):
        count = np.round(rng.integers(*FLUSH[flush], n) * vigour).astype(int)
        if flush == 2:
            count = np.where(grand >= 0, count, 0)
        k = np.repeat(np.arange(n), count)
        j = np.concatenate([np.arange(c) for c in count]) / np.repeat(count, count)
        axis = a[k]
        if flush == 0:
            # Crowded toward the tip of the new flush.
            h = ext[k] * (.2 + .8 * j**.55)
            base = pos[tips][k] + axis*h[:, None]
            theta = np.radians(80 - 52*j**1.3 + rng.normal(0, 7, len(k)))
            age = .15 * (1 - j) + rng.uniform(0, .25, len(k))
            scale = np.where(j > .8, .55 + .4*rng.random(len(k)), .85 + .3*rng.random(len(k)))
        else:
            near, far = (parent[tips], tips) if flush == 1 else (grand, parent[tips])
            seg = pos[far] - pos[near]
            h = rng.uniform(.15, .9, len(k))
            base = pos[near[k]] + seg[k]*h[:, None]
            theta = np.radians(rng.uniform(62, 95, len(k)))
            age = (.55 + rng.uniform(0, .45, len(k))) if flush == 1 else rng.uniform(.8, 1., len(k))
            scale = .9 + .3*rng.random(len(k))
        phi = (np.arange(len(k)) * 2.39996 + rng.normal(0, .3, len(k)))
        b1, b2 = basis(axis)
        out = np.cos(phi)[:, None]*b1 + np.sin(phi)[:, None]*b2
        d = np.cos(theta)[:, None]*axis + np.sin(theta)[:, None]*out
        # Weight bends older, flatter leaves down.
        droop = (.15 + .45*age) * (1 - .6*np.abs(d[:, 2]))
        d = unit(d - UP*droop[:, None] + rng.normal(0, .06, d.shape))
        # The upper face turns to the light: up, and out of the crown.
        rad = base[:, :2] / np.maximum(np.linalg.norm(base[:, :2], axis=1, keepdims=True), .1)
        outward = np.c_[rad, np.zeros(len(k))]
        # Upper faces turn to the light; young leaves stand a little more
        # upright, so from the side one sees glossy green with flashes of
        # rust underside.
        jitter = (.18 + .17*(1 - age))[:, None]
        nrm = .35*axis + UP*(.62 + .38*age[:, None]) + .8*outward + rng.normal(0, 1, d.shape)*jitter
        flip = turned[k] & (rng.random(len(k)) < .7)
        nrm[flip] = nrm[flip]*[1, 1, -1] - UP*.4 + rng.normal(0, .3, (flip.sum(), 3))
        nrm = unit(nrm - (nrm*d).sum(1, keepdims=True)*d)
        P.append(base + out*.004)
        D.append(d)
        N.append(nrm)
        S.append(scale * rng.uniform(*size, len(k)))
        A.append(age)
    P, D, N, S, A = map(np.concatenate, (P, D, N, S, A))
    # Clearance pruning: nothing hangs into the walkway or street space.
    tip = P + D*S[:, None]
    low = np.minimum(P[:, 2], tip[:, 2])
    p = tree['params']
    floor = np.maximum(clearance(p, P[:, 0], P[:, 1]), clearance(p, tip[:, 0], tip[:, 1]))
    keep = low > floor
    P, D, N, S, A = P[keep], D[keep], N[keep], S[keep], A[keep]
    X = np.cross(D, N)
    rot = euler_xyz(np.stack([X, D, N], -1))
    tone = rng.random(len(P))
    proto = rng.integers(0, prototypes, len(P))
    return dict(pos=P, rot=rot, scale=S, age=A, tone=tone, proto=proto), shoots
