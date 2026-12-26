"""Monterey cypress seed cones. Pure NumPy.

A cone is a woody ball 2.5-4 cm across, a little longer than wide, of
four to six pairs of shield-shaped (peltate) scales that meet along
seams, each scale's face swelling to a short, blunt boss (umbo) at its
middle. It sits on a short, thick stalk. Cones stay closed on the tree for
years, glossy brown at first and weathering grey. The cone's stalk leaves
the branch at the origin along +Z; the size is its diameter.
"""
from math import pi

import numpy as np

STALK_REACH = .35      # stalk length, in cone diameters
PROTOTYPES = 4


def _fib(n):
    k = np.arange(n) + .5
    z = 1 - 2 * k / n
    a = k * pi * (3 - 5 ** .5)
    r = np.sqrt(1 - z * z)
    return np.stack([r * np.cos(a), r * np.sin(a), z], 1)


def cone(index, size=1.):
    rng = np.random.default_rng(np.random.SeedSequence([1167, 91, index]))
    nu, nv = 56, 40
    u = np.linspace(0, 2 * pi, nu, endpoint=False)
    v = np.linspace(0, pi, nv)
    V, U = np.meshgrid(v, u, indexing='ij')
    dirs = np.stack([np.sin(V) * np.cos(U), np.sin(V) * np.sin(U), np.cos(V)], -1).reshape(-1, 3)
    # Scale centres: four to six decussate pairs, jittered.
    n = int(rng.choice([8, 10, 10, 12]))
    c = _fib(n) + rng.normal(0, .08, (n, 3))
    c /= np.linalg.norm(c, axis=1, keepdims=True)
    d = np.arccos(np.clip(dirs @ c.T, -1, 1))           # angular distance to each centre
    part = np.partition(d, 1, axis=1)
    d1, d2 = part[:, 0], part[:, 1]
    edge = (d2 - d1)                                      # 0 on a seam
    cell = 2.1 / np.sqrt(n)
    face = np.clip(1 - (d1 / cell) ** 2, 0, 1)
    umbo = np.exp(-(d1 / (.16 * cell)) ** 2)
    seam = np.exp(-(edge / .05) ** 2)
    h = .06 * face - .05 * seam + .05 * umbo
    R = .5 * size * (1 + h) * rng.uniform(.95, 1.05)
    stretch = np.array([1., 1., rng.uniform(1.06, 1.16)])
    centre = np.array([0., 0., (STALK_REACH + .5) * size])
    verts = centre + dirs * R[:, None] * stretch
    idx = np.arange(nv * nu).reshape(nv, nu)
    nxt = np.roll(idx, -1, axis=1)
    faces = np.stack([idx[:-1], nxt[:-1], nxt[1:], idx[1:]], -1).reshape(-1, 4)
    # The stalk: short and thick, from inside the branch into the cone.
    t = np.linspace(-.25, 1, 6)
    ang = np.linspace(0, 2 * pi, 10, endpoint=False)
    sr = size * (.1 + .03 * (1 - np.clip(t, 0, 1)))
    ring = np.stack([np.cos(ang), np.sin(ang), np.zeros_like(ang)], 1)
    stalk = (np.array([0, 0, 1.])[None, None] * (t * (STALK_REACH + .2) * size)[:, None, None]
             + sr[:, None, None] * ring[None]).reshape(-1, 3)
    m = len(ang)
    sidx = np.arange(len(t))[:, None] * m + np.arange(m)[None] + len(verts)
    snxt = np.roll(sidx, -1, axis=1)
    sf = np.stack([sidx[:-1], snxt[:-1], snxt[1:], sidx[1:]], -1).reshape(-1, 4)
    verts = np.vstack([verts, stalk])
    faces = np.vstack([faces, sf])
    attrs = dict(
        seam=np.r_[seam, np.ones(len(stalk))].astype(np.float32),
        umbo=np.r_[umbo, np.zeros(len(stalk))].astype(np.float32),
        face=np.r_[face, np.zeros(len(stalk))].astype(np.float32),
    )
    return verts, faces, attrs
