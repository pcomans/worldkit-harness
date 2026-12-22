"""Leafy shoot clusters of Metrosideros excelsa. Pure NumPy.

A cluster is a short woody twig that forks two or three times; every final
shoot ends in a rosette of opposite, decussate leaves crowded toward the tip.
Leaves are thick, elliptic-oblong, 4-9 cm, with a short petiole, a sunken
midrib and slightly rolled-under margins. The youngest pair at each tip is
small, upright and felted silver on both sides. Local frame: the cluster
starts at the origin and grows along +Z.
"""
from math import cos, sin, pi
import numpy as np

UP = np.array([0., 0., 1.])


def unit(v):
    return v/np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def perp(a):
    t = np.array([1., 0., 0.]) if abs(a[0]) < .9 else np.array([0., 1., 0.])
    t = unit(t - a*np.dot(a, t))
    return t, np.cross(a, t)


def tube(points, radii, sides):
    """Quads of a closed-ring tube along points (parallel-transport frames)."""
    points = np.asarray(points, float)
    tan = unit(np.gradient(points, axis=0))
    n, _ = perp(tan[0])
    verts = []
    a = np.arange(sides)*2*pi/sides
    for p, d, r in zip(points, tan, radii):
        n = unit(n - d*np.dot(n, d)); b = np.cross(d, n)
        verts.append(p + r*(np.cos(a)[:, None]*n + np.sin(a)[:, None]*b))
    verts = np.concatenate(verts)
    i = np.arange((len(points) - 1)*sides)
    j = np.where(i % sides == sides - 1, i + 1 - sides, i + 1)
    return verts, np.stack([i, j, j + sides, i + sides], 1)


def leaf(rng, length, young):
    """One leaf blade plus petiole in its own frame: base at origin, along +Y,
    upper (adaxial) face toward +Z. Returns verts, quads, uv."""
    nu, nv = 9, 7
    width = length*rng.uniform(.36, .47)
    u = np.r_[-.13, -.06, np.linspace(0, 1, nu)]          # petiole first
    v = np.linspace(-1, 1, nv)
    U, V = np.meshgrid(u, v, indexing='ij')
    t = np.clip(U, 0, 1)
    # Elliptic-oblong, widest just past the middle, blunt apex, tapered base.
    half = width/2*np.clip(1 - (2*t**.92 - 1)**2, 0, 1)**.55
    half = np.where(U < 0, .0022 + 0*U, np.maximum(half, .0018))
    x = V*half
    y = U*length
    z = .13*np.abs(x) - .3*width*np.maximum(0, np.abs(V) - .62)**2
    z += length*(.07*np.sin(pi*t) - rng.uniform(.04, .14)*t**2)  # arch, droop
    z += rng.normal(0, .0012)*np.sin(pi*t)*V                   # slight twist
    if young:
        z += .2*np.abs(x)                                       # cupped
    verts = np.stack([x, y, z], -1).reshape(-1, 3)
    k = len(v)
    idx = np.arange((len(u) - 1)*k).reshape(len(u) - 1, k)[:, :-1].ravel()
    quads = np.stack([idx, idx + 1, idx + k + 1, idx + k], 1)   # normal +Z
    uv = np.stack([U, V], -1).reshape(-1, 2)
    return verts, quads, uv


def frame(d, n):
    """Columns: leaf X (width), Y (length), Z (upper face)."""
    d = unit(d); n = unit(n - d*np.dot(n, d))
    return np.stack([np.cross(d, n), d, n], 1)


class Builder:
    def __init__(self):
        self.wood = ([], [], [])     # verts, quads, radius
        self.leaves = ([], [], [], [], [])   # verts, quads, uv, age, rand
        self.flowers = ([], [], [], [])      # verts, quads, along-stamen, rand
        self.nw = 0; self.nl = 0; self.nf = 0

    def twig(self, pts, r0, r1):
        sides = 6 if r0 > .0025 else 4
        v, f = tube(pts, np.linspace(r0, r1, len(pts)), sides)
        self.wood[0].append(v); self.wood[1].append(f + self.nw)
        self.wood[2].append(np.repeat(np.linspace(r0, r1, len(pts)), sides))
        self.nw += len(v)

    def stamen(self, pts, r0, r1, rnd, sides=3):
        v, f = tube(pts, np.linspace(r0, r1, len(pts)), sides)
        self.flowers[0].append(v); self.flowers[1].append(f + self.nf)
        self.flowers[2].append(np.repeat(np.linspace(0, 1, len(pts)), sides))
        self.flowers[3].append(np.full(len(v), rnd))
        self.nf += len(v)

    def leaf(self, v, f, uv, age, rnd):
        self.leaves[0].append(v); self.leaves[1].append(f + self.nl)
        self.leaves[2].append(uv); self.leaves[3].append(np.full(len(v), age))
        self.leaves[4].append(np.full(len(v), rnd))
        self.nl += len(v)


def inflorescence(B, rng, tip, axis):
    """A terminal compound cyme: felted stalks carrying 8-18 flowers, each a
    small woolly cup with a brush of 30-40 crimson stamens tipped with
    darker anthers. Coded as 'st' 0 (base) to 1 (tip); the cup is -1."""
    s1, s2 = perp(axis)
    arms = int(rng.integers(3, 6))
    for i in range(arms):
        phi = 2*pi*(i + rng.uniform(-.2, .2))/arms
        out = cos(phi)*s1 + sin(phi)*s2
        d = unit(axis*rng.uniform(.6, 1.1) + out)
        arm_end = tip + d*rng.uniform(.012, .025)
        B.twig(np.linspace(tip, arm_end, 3), .0016, .0011)
        for j in range(int(rng.integers(2, 5))):
            fd = unit(d + axis*.6 + rng.normal(0, .35, 3))
            base = arm_end + fd*rng.uniform(.004, .012)
            B.twig(np.linspace(arm_end, base, 3), .0009, .0008)
            cup = base + fd*.006
            B.stamen(np.linspace(base, cup, 3), .0018, .0032, -1., 6)
            f1, f2 = perp(fd)
            n = int(rng.integers(28, 40))
            rnd = rng.random()
            for k in range(n):
                a = rng.uniform(0, 2*pi)
                spread = rng.uniform(.1, .95)
                sd = unit(fd*cos(spread) + (cos(a)*f1 + sin(a)*f2)*sin(spread))
                L = rng.uniform(.022, .036)
                t = np.linspace(0, 1, 4)[:, None]
                pts = cup + (cos(a)*f1 + sin(a)*f2)*.0025 + sd*L*t + (sd - fd)*L*.25*t**2 - UP*L*.06*t**2
                B.stamen(pts, .00045, .0003, rnd)


def rosette(B, rng, base, axis, length, scale, bloom=None):
    """A final shoot: stem with decussate leaf pairs crowding toward the tip."""
    s1, s2 = perp(axis)
    bend = unit(rng.normal(0, 1, 3))*.18 + UP*.12
    t = np.linspace(0, 1, 7)[:, None]
    pts = base + (t*axis + t**2*bend)*length
    B.twig(pts, .0032*scale**.5, .0017)
    pairs = int(rng.integers(4, 7))
    # Internodes shorten toward the apex: leaves crowd into a rosette.
    where = 1 - (1 - np.linspace(0, 1, pairs + 1)[1:])**1.9
    where = .32 + .68*where
    phase = rng.uniform(0, pi)
    for k, w in enumerate(where):
        i = min(int(w*6), 5); f = w*6 - i
        p = pts[i]*(1 - f) + pts[i + 1]*f
        a = unit(pts[i + 1] - pts[i])
        young = k == pairs - 1
        rel = k/(pairs - 1)
        size = (.068 + .022*rng.random())*scale*(1 - .5*rel**3)
        if young:
            size *= rng.uniform(.38, .55)
        theta = np.radians((rng.uniform(62, 85) if rel < .5 else rng.uniform(42, 66)) if not young
                           else rng.uniform(14, 28))
        for side in (0, 1):
            phi = phase + k*pi/2 + side*pi + rng.normal(0, .12)
            s = cos(phi)*s1 + sin(phi)*s2
            d = cos(theta)*a + sin(theta)*s
            n = sin(theta)*a - cos(theta)*s
            # Leaves turn their faces partly toward the sky; held ascending,
            # they show their white undersides to the street as well.
            n = unit(n + UP*rng.uniform(.1, .8))
            v, q, uv = leaf(rng, size, young)
            M = frame(d, n)
            B.leaf(p + v@M.T, q, uv, 0. if young else .35 + .65*(1 - rel), rng.random())
    # terminal bud, or in summer a crimson inflorescence
    tip = pts[-1]
    v, q, uv = leaf(rng, .012*scale, True)
    if bloom is not None and bloom.random() < .8:
        inflorescence(B, bloom, tip, unit(pts[-1] - pts[-2]))
    else:
        B.leaf(tip + v@frame(axis, s1).T, q, uv, 0., rng.random())


def cluster(index, bloom=False):
    """Shoot cluster prototype `index`: wood, leaf (and flower) geometry.
    The flowering variant has the same shoots and leaves, plus flowers."""
    rng = np.random.default_rng(9100 + index)
    fl = np.random.default_rng(9300 + index) if bloom else None
    B = Builder()
    scale = rng.uniform(.9, 1.1)

    def shoot(base, axis, length, r0, depth):
        t = np.linspace(0, 1, 6)[:, None]
        wander = unit(rng.normal(0, 1, 3))*.15
        pts = base + (t*axis + t**2*wander)*length
        if depth == 0:
            rosette(B, rng, base, axis, length, scale, fl)
            return
        r1 = r0*.72
        B.twig(pts, r0, r1)
        end = pts[-1]; a = unit(pts[-1] - pts[-2])
        s1, s2 = perp(a)
        n = 2 if rng.random() < .55 else 3
        phase = rng.uniform(0, 2*pi)
        for k in range(n):
            phi = phase + 2*pi*k/n
            spread = np.radians(rng.uniform(22, 48)) if k < 2 or n == 2 else np.radians(rng.uniform(0, 14))
            d = unit(cos(spread)*a + sin(spread)*(cos(phi)*s1 + sin(phi)*s2) + UP*.12)
            shoot(end, d, length*rng.uniform(.62, .82), r1*.82, depth - 1)

    depth = 3 if index % 4 else 2
    shoot(np.zeros(3), UP, rng.uniform(.1, .17), .0062, depth)
    W = [np.concatenate(x) for x in B.wood]
    L = [np.concatenate(x) for x in B.leaves]
    F = [np.concatenate(x) if x else np.zeros((0, 3) if i == 0 else (0, 4) if i == 1 else 0)
         for i, x in enumerate(B.flowers)]
    return dict(wood_verts=W[0], wood_faces=W[1], wood_radius=W[2],
                leaf_verts=L[0], leaf_faces=L[1], leaf_uv=L[2], leaf_age=L[3], leaf_rand=L[4],
                flower_verts=F[0], flower_faces=F[1].astype(int), flower_t=F[2], flower_rand=F[3])
