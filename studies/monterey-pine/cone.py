"""Closed Monterey pine cones. Pure NumPy.

The cone is lopsided: scales on the side facing away from the branch grow
into swollen, rounded knobs, while those against the branch stay small and
flat. Scales sit on the 8 and 13 spirals, each with a diamond-shaped
apophysis and a small central umbo. The cone runs along +Z from its stalk
at the origin; +X is the swollen side.
"""
from math import pi

import numpy as np

GOLDEN = pi * (3 - 5 ** .5)
STALK_REACH = .13     # cone axis to branch surface at the base, in cone lengths


def cone(index, length=1.):
    rng = np.random.default_rng(np.random.SeedSequence([2949, 91, index]))
    asym = rng.uniform(.4, .6)
    nu, nv = 96, 120                    # around, along
    v = np.linspace(0, 1, nv)
    a = np.linspace(0, 2 * pi, nu, endpoint=False)
    V, A = np.meshgrid(v, a, indexing='ij')
    # Ovoid profile, widest a third of the way up, pointed at the tip.
    # The rings close to points at both ends, so the cone is closed.
    prof = np.sin(pi * np.clip(V, 0, 1) ** .75) ** .75 * (1 - .22 * V) + .025 * np.sin(pi * V) ** .5
    side = np.cos(A)
    swell = 1 + asym * np.clip(side, 0, 1) ** 1.5 * (1 - V) ** 1.2
    R = .27 * length * prof * swell * rng.uniform(.92, 1.06)
    # Scales on the golden spiral: find each vertex's nearest scale.
    n = 150
    k = np.arange(n) + .5
    sv = (k / n) ** .92
    sa = (k * GOLDEN) % (2 * pi)
    cell = 1.15 / np.sqrt(n)
    dv = (V.ravel()[:, None] - sv[None, :]) / .62
    da = np.angle(np.exp(1j * (A.ravel()[:, None] - sa[None, :]))) / (2 * pi) * (.55 + .45 * prof.ravel()[:, None])
    # Diamond (L1) metric along the two spiral directions.
    c, s = np.cos(.62), np.sin(.62)
    p1 = dv * c + da * s
    p2 = -dv * s + da * c
    dist = (np.abs(p1) + np.abs(p2)) / cell
    near = np.argmin(dist, axis=1)
    d1 = np.take_along_axis(dist, near[:, None], 1)[:, 0]
    part = np.partition(dist, 1, axis=1)
    edge = (part[:, 1] - part[:, 0])
    pillow = np.clip(1 - np.clip(d1, 0, 1) ** 2, 0, 1) ** 1.5
    knob = (.3 + 1.15 * np.clip(side.ravel(), 0, 1) ** 2 * (1 - V.ravel()) ** .8)
    umbo = np.exp(-(d1 / .12) ** 2)
    # Knobbed outer scales: a raised boss on each apophysis.
    # Rounded, nipple-like knobs with the umbo sunk in their tops.
    h = (pillow * .85 + .15 * np.clip(edge * 3, 0, 1)) * knob - umbo * .25 * knob
    seam = 1 - np.clip(edge * 5, 0, 1)
    R = R * (1 + .3 * h.reshape(R.shape) * (.3 + prof))
    # The swollen side grows faster, so the cone curves towards the
    # branch and its apex points off-centre.
    X = R * np.cos(A) - .1 * length * V ** 1.8
    Y = R * np.sin(A)
    Z = V * length
    verts = np.stack([X, Y, Z], -1).reshape(-1, 3)
    idx = np.arange(nv * nu).reshape(nv, nu)
    nxt = np.roll(idx, -1, axis=1)
    faces = np.stack([idx[:-1], nxt[:-1], nxt[1:], idx[1:]], -1).reshape(-1, 4)
    # The stalk: short and thick, leaving the cone's base and curving back
    # to the branch, which lies on the cone's -X side (STALK_REACH from its
    # axis, in cone lengths). It ends a little inside the wood, capped.
    t = np.linspace(0, 1, 7)
    cen = np.stack([-(STALK_REACH + .03) * (1 - np.cos(t * pi / 2)), 0 * t,
                    .03 - .06 * np.sin(t * pi / 2)], -1) * length
    tan = np.gradient(cen, axis=0)
    tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    ny = np.array([0., 1., 0.])
    nx = np.cross(ny, tan)
    sr = length * (.045 - .006 * t + .012 * t ** 6)
    ang = a[::8]
    rings = cen[:, None] + sr[:, None, None] * (np.cos(ang)[None, :, None] * nx[:, None]
                                                + np.sin(ang)[None, :, None] * ny[None, None])
    stalk = np.vstack([rings.reshape(-1, 3), np.repeat(cen[-1:], len(ang), 0)])
    m = len(ang)
    sidx = np.arange(len(t) + 1)[:, None] * m + np.arange(m)[None] + len(verts)
    snxt = np.roll(sidx, -1, axis=1)
    sf = np.stack([sidx[:-1], snxt[:-1], snxt[1:], sidx[1:]], -1).reshape(-1, 4)
    verts = np.vstack([verts, stalk])
    faces = np.vstack([faces, sf])
    attrs = dict(
        seam=np.r_[seam, np.ones(len(stalk))].astype(np.float32),
        umbo=np.r_[umbo, np.zeros(len(stalk))].astype(np.float32),
        knob=np.r_[(h / 1.6).ravel(), np.zeros(len(stalk))].astype(np.float32),
    )
    return verts, faces, attrs


PROTOTYPES = 4
