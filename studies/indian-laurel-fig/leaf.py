"""Shoot prototypes for the fig crown, without Blender.

A shoot is a young stem with alternate leaves in a 2/5 spiral, a pointed
stipule sheath at the tip, sometimes a side shoot and pairs of axillary
figs. Leaves are elliptic with a short blunt tip, folded along the midrib
and arched. The prototypes are fixed for the species (seeded by index), so
every tree shares them; trees differ in where and how shoots are placed.

Local frame: the shoot grows along +Z from the origin; its upper leaf
surfaces face mostly +Z, outward from the crown.
"""
from math import pi

import numpy as np

from form import unit, perpendicular
from wood import frames, arc

PROTOTYPES = 12
GOLDEN = 2 * pi * 2 / 5 + .07      # near-2/5 phyllotaxis
FIG_RADIUS = (.003, .0048)         # figs 6-10 mm across


def leaf_size(rng, pos):
    """Blade length and width in metres for a leaf at relative position pos
    along its shoot (1 at the tip). Elliptic, 5-8 cm by 2.5-4 cm on mature
    leaves: length about 1.9 to 2.4 times the width."""
    young = np.clip((pos - .78) / .2, 0, 1)
    L = rng.uniform(.05, .078) * (1 - .55 * young) * (.88 + .15 * (1 - abs(pos - .45)))
    W = L / rng.uniform(1.9, 2.4)
    return L, W


def blade(L, W, fold, arch, twist, rng, nu=16, nv=3):
    """Leaf blade in its own frame: base at origin, along +Y, upper side +Z."""
    t = np.linspace(0, 1, nu + 1) ** .9
    # Cuneate base, widest near the middle, tapering to an acute tip that
    # narrows a little faster at the end (short-acuminate).
    half = (t + .01) ** .8 * (1 - t) ** .85
    half /= half.max()
    half *= 1 - .3 * np.clip((t - .78) / .22, 0, 1) ** .9
    s = np.linspace(-1, 1, 2 * nv + 1)
    T, S = np.meshgrid(t, s, indexing='ij')
    x = S * half[:, None] * W / 2
    y = T * L
    z = fold * np.abs(S) ** 1.4 * half[:, None] * W / 2
    z -= arch * L * T ** 2
    z += .0012 * np.sin(T * 23 + S * 2 + rng.uniform(0, 6)) * np.abs(S)
    c, sn = np.cos(twist * T), np.sin(twist * T)
    x, z = x * c - z * sn, x * sn + z * c
    v = np.stack([x, y, z], -1).reshape(-1, 3)
    uv = np.stack([S, T], -1).reshape(-1, 2)
    cols = 2 * nv + 1
    i = np.arange(nu)[:, None] * cols + np.arange(2 * nv)[None, :]
    f = np.stack([i, i + 1, i + cols + 1, i + cols], -1).reshape(-1, 4)
    return v, f, uv


class Builder:
    def __init__(self):
        self.v, self.f, self.uv, self.mat = [], [], [], []
        self.age, self.rand = [], []
        self.count = 0

    def add(self, v, f, uv, mat, age, rand):
        self.v.append(v); self.f.append(f + self.count); self.uv.append(uv)
        self.mat.append(np.full(len(f), mat)); self.age.append(np.full(len(v), age)); self.rand.append(np.full(len(v), rand))
        self.count += len(v)

    def tube(self, pts, rad, mat, age, rand, sides=6, cap=False):
        _, N, B = frames(pts)
        a = np.arange(sides) * 2 * pi / sides
        ring = np.cos(a)[None, :, None] * N[:, None] + np.sin(a)[None, :, None] * B[:, None]
        v = (pts[:, None] + ring * rad[:, None, None]).reshape(-1, 3)
        m = len(pts)
        idx = np.arange((m - 1) * sides)
        nxt = np.where(idx % sides == sides - 1, idx + 1 - sides, idx + 1)
        f = np.stack([idx, nxt, nxt + sides, idx + sides], 1)
        u = np.tile(a / (2 * pi), m)
        uv = np.stack([u, np.repeat(arc(pts), sides)], 1)
        if cap:
            v = np.vstack([v, pts[-1]])
            tip = len(v) - 1
            last = np.arange((m - 1) * sides, m * sides)
            f = np.vstack([f, np.stack([last, np.roll(last, -1), np.full(sides, tip), np.full(sides, tip)], 1)])
            uv = np.vstack([uv, [0, arc(pts)[-1]]])
        self.add(v, f, uv, mat, age, rand)

    def sphere(self, c, r, mat, age, rand, n=8):
        th = np.linspace(0, pi, n + 1)
        ph = np.linspace(0, 2 * pi, 2 * n + 1)[:-1]
        T, P = np.meshgrid(th, ph, indexing='ij')
        v = c + r * np.stack([np.sin(T) * np.cos(P), np.sin(T) * np.sin(P), np.cos(T) * 1.08], -1).reshape(-1, 3)
        cols = 2 * n
        i = np.arange(n)[:, None] * cols + np.arange(cols)[None, :]
        j = i - i % cols + (i % cols + 1) % cols
        f = np.stack([i, i + cols, j + cols, j], -1).reshape(-1, 4)
        uv = np.stack([P / (2 * pi), T / pi], -1).reshape(-1, 2)
        self.add(v, f, uv, mat, age, rand)

    def arrays(self):
        return dict(v=np.concatenate(self.v), f=np.concatenate(self.f), uv=np.concatenate(self.uv),
                    mat=np.concatenate(self.mat), age=np.concatenate(self.age), rand=np.concatenate(self.rand))


BLADE, STEM, FIG, SHEATH = 0, 1, 2, 3


def stem(b, rng, base, direction, length, r0, leaves, figs, depth=0):
    """One leafy stem; may fork once."""
    n = 10
    u = np.linspace(0, 1, n)[:, None]
    side = perpendicular(direction)
    curl = unit(side * rng.normal(0, 1) + np.cross(direction, side) * rng.normal(0, 1)) * rng.uniform(.05, .22)
    pts = base + length * (u * direction + u ** 2 * curl + u ** 2 * np.array([0, 0, .0]))
    rad = r0 * (1 - .55 * u[:, 0]) + .0004
    b.tube(pts, rad, STEM, .3, rng.random(), sides=6)
    tip = unit(pts[-1] - pts[-2])
    # Stipule sheath: a slim pale cone that protects the next leaf.
    sh = .008 + .01 * rng.random()
    cone = pts[-1] + tip * np.linspace(0, sh, 5)[:, None]
    b.tube(cone, np.linspace(rad[-1] * 1.1, .0002, 5), SHEATH, 0., rng.random(), sides=5)
    s = arc(pts)
    # Internodes shorten toward the tip; the oldest leaves sit lowest.
    positions = 1 - (np.linspace(0, 1, leaves + 1)[1:] ** 1.35)[::-1] * .92
    phase = rng.uniform(0, 2 * pi)
    fig_slots = set(rng.choice(leaves, size=min(figs, leaves), replace=False).tolist()) if figs else set()
    for k, pos in enumerate(np.sort(positions)):
        at = np.interp(pos * s[-1], s, np.arange(n))
        i = min(int(at), n - 2)
        f = at - i
        p = pts[i] * (1 - f) + pts[i + 1] * f
        t, N, B = frames(pts)
        T = unit(t[i] * (1 - f) + t[i + 1] * f)
        ang = phase + k * GOLDEN
        radial = unit(np.cos(ang) * N[i] + np.sin(ang) * B[i])
        age = 1 - pos                     # 0 at the tip: newest
        young = np.clip((pos - .78) / .2, 0, 1)
        L, W = leaf_size(rng, pos)
        # Petiole leaves the stem at 35-65 degrees; tip leaves stay erect.
        lift = np.radians(rng.uniform(38, 65) * (1 - .5 * young))
        pdir = unit(np.cos(lift) * T + np.sin(lift) * radial)
        plen = rng.uniform(.008, .015) * (1 - .4 * young)
        pet = p + pdir * np.linspace(0, plen, 4)[:, None]
        pet[2:] += np.array([0, 0, -.001])
        b.tube(pet, np.linspace(.0011, .0008, 4), STEM, age, rng.random(), sides=4)
        # Blade frame: long axis bends out from the petiole, upper face toward +Z and outward.
        out = unit(pdir * .6 + radial * .4 + np.array([0, 0, .25]) * (1 - young))
        face = unit(np.array([0., 0., 1.]) * .65 + radial * .35 - out * .3)
        face = unit(face - np.dot(face, out) * out)
        xaxis = np.cross(out, face)
        v, fq, uv = blade(L, W, rng.uniform(.25, .55), rng.uniform(.03, .14), rng.uniform(-.35, .35), rng)
        v = pet[-1] + v[:, :1] * xaxis + v[:, 1:2] * out + v[:, 2:3] * face
        b.add(v, fq, uv, BLADE, age, rng.random())
        if k in fig_slots and pos < .8:
            for side_ in (-1, 1):
                fd = unit(radial * .7 + side_ * np.cross(T, radial) * .5 - T * .2)
                stalk = p + fd * .004
                r = rng.uniform(*FIG_RADIUS)
                b.sphere(stalk + fd * r, r, FIG, rng.random(), rng.random())
    if depth == 0 and rng.random() < .55:
        j = int(rng.integers(3, 6))
        d = unit(unit(pts[j + 1] - pts[j]) + perpendicular(direction) * rng.uniform(-.9, .9) + np.cross(direction, perpendicular(direction)) * rng.uniform(-.9, .9))
        stem(b, rng, pts[j], d, length * rng.uniform(.45, .7), r0 * .7, max(3, leaves // 2), figs // 2, 1)


def shoot(index):
    """A spray: a short bare twig from last year that fans into 3-5 leafy shoots."""
    rng = np.random.default_rng(7100 + index)
    b = Builder()
    base_len = rng.uniform(.05, .11)
    axis = unit(np.array([rng.normal(0, .12), rng.normal(0, .12), 1.]))
    u = np.linspace(0, 1, 6)[:, None]
    twig = u * axis * base_len + u ** 2 * np.array([rng.normal(0, .01), rng.normal(0, .01), 0])
    b.tube(twig, np.linspace(.0042, .0034, 6), STEM, 1., rng.random(), sides=7)
    shoots = int(rng.integers(3, 6))
    spin = rng.uniform(0, 2 * pi)
    e1 = perpendicular(axis)
    e2 = np.cross(axis, e1)
    figs = int(rng.integers(1, 4)) if index % 3 == 0 else 0
    for k in range(shoots):
        lead = k == 0
        j = 5 if lead else int(rng.integers(2, 5))
        ang = spin + k * 2 * pi / shoots + rng.uniform(-.3, .3)
        tilt = 0. if lead else rng.uniform(.45, .95)
        d = unit(axis + tilt * (np.cos(ang) * e1 + np.sin(ang) * e2))
        length = rng.uniform(.13, .24) * (1.15 if lead else 1.)
        stem(b, rng, twig[j], d, length, .0029 if lead else .0025, int(rng.integers(7, 12)), figs if lead else 0, depth=1)
    return b.arrays()


def litter(index):
    """A single fallen leaf, flattened and curled, for the ground."""
    rng = np.random.default_rng(9100 + index)
    b = Builder()
    L = rng.uniform(.05, .08)
    v, f, uv = blade(L, L / rng.uniform(1.9, 2.4), rng.uniform(-.2, .6), rng.uniform(-.05, .08), rng.uniform(-.5, .5), rng)
    b.add(v, f, uv, BLADE, 1., rng.random())
    return b.arrays()
