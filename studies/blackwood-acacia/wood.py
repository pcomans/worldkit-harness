"""Tube meshes for the skeleton's chains. Pure NumPy.

Each chain becomes one closed tube. Rings carry a seamless bark coordinate
(radius times the ring's cosine and sine, and arc length) offset per chain,
so the bark pattern has true scale and no seam. Thick wood gets a lobed,
fluted section; branch bases swell into a collar; cut stubs end in a
rounded callus with a flat cut face.
"""
from math import pi

import numpy as np

from structure import TRUNK, STUB, ROOT, unit


def spline(points, radii, spacing):
    """Catmull-Rom resample at roughly `spacing(radius)` metres."""
    P = np.asarray(points, float)
    R = np.asarray(radii, float)
    if len(P) < 2:
        return P, R
    ext = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out, rad = [P[0]], [R[0]]
    for i in range(len(P) - 1):
        p0, p1, p2, p3 = ext[i:i + 4]
        seg = np.linalg.norm(p2 - p1)
        n = max(1, int(np.ceil(seg / max(spacing(min(R[i], R[i + 1])), 1e-3))))
        for t in np.arange(1, n + 1) / n:
            t2, t3 = t * t, t * t * t
            p = .5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append(p)
            rad.append(R[i] + (R[i + 1] - R[i]) * t)
    return np.array(out), np.array(rad)


def sides_for(r):
    return int(np.clip(round(2 * pi * r / .011), 6, 128))


def tube(points, radii, rng, kind=None, cut=False, collar=0., cap=1.5):
    """Return verts, quads, bark coordinates and girth for one chain."""
    sides = sides_for(max(radii[:3].max() if len(radii) > 2 else radii.max(), radii[0]))
    spacing = lambda r: float(np.clip(2 * pi * r / sides * 1.25, .008, .09))
    P, R = spline(points, radii, spacing)
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    keep = np.r_[True, seg > 1e-5]
    P, R = P[keep], R[keep]
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    tan = unit(np.gradient(P, axis=0)) if len(P) > 1 else np.array([[0, 0, 1.]])
    # A branch swells where it leaves its parent: the collar.
    # `collar` is the parent's radius; a co-dominant fork gets none.
    if collar > 0 and R[0] < .55 * collar:
        k = .4 * np.clip(1 - R[0] / collar, 0, 1) ** .7
        R = R * (1 + k * np.exp(-arc / (1.6 * R[0] + 1e-4)))
    x = np.array([1., 0, 0]) if abs(tan[0, 0]) < .9 else np.array([0, 1., 0])
    normals = []
    for d in tan:
        x = unit(x - np.dot(x, d) * d)
        normals.append(x)
    normals = np.array(normals)
    binorm = np.cross(tan, normals)
    a = np.arange(sides) * 2 * pi / sides
    phase = rng.uniform(0, 2 * pi)
    # Section: a few broad lobes and fine fluting, stronger on old wood,
    # wandering slowly along the stem.
    big = np.clip((R - .04) / .2, 0, 1)[:, None]
    twist = phase + arc[:, None] * rng.uniform(-.25, .25)
    lobes = (.05 * np.sin(3 * a + twist) + .035 * np.sin(5 * a + 1.7 * twist + 1)
             + .02 * np.sin(9 * a - 2.2 * twist) + .012 * np.sin(17 * a + 3 * arc[:, None]))
    sec = 1 + big * lobes
    if kind == TRUNK:
        # Buttress lobes at the root flare.
        foot = np.exp(-np.maximum(P[:, 2], -.3) / .28)[:, None]
        nb = int(rng.integers(4, 7))
        sec = sec + foot * .22 * np.maximum(0, np.cos(nb * (a + phase) / 1)) ** 2
    r = R[:, None] * sec
    verts = P[:, None, :] + r[:, :, None] * (np.cos(a)[None, :, None] * normals[:, None, :]
                                            + np.sin(a)[None, :, None] * binorm[:, None, :])
    if kind == TRUNK:
        # The widest feet dive like the roots (structure.py), so that on a slope none ends in the air.
        verts[:, :, 2] -= np.minimum(2.2 * np.maximum(0, r - .9), 1.3)
    n = len(P)
    i = np.arange((n - 1) * sides)
    nxt = np.where(i % sides == sides - 1, i + 1 - sides, i + 1)
    faces = np.stack((i, nxt, nxt + sides, i + sides), -1)
    off = rng.uniform(-50, 50, 3)
    bark = np.stack([R[:, None] * np.cos(a)[None] + off[0], R[:, None] * np.sin(a)[None] + off[1],
                     np.broadcast_to(arc[:, None] + off[2], (n, sides))], -1).reshape(-1, 3)
    girth = np.repeat(R, sides)
    verts = verts.reshape(-1, 3)
    cutface = np.zeros(len(verts))
    # Close the end: a cut face on a stub, a cone to a point on a twig.
    if cut:
        c = len(verts)
        rim = verts[-sides:]
        centre = P[-1] + tan[-1] * R[-1] * .08
        inner = centre + (rim - P[-1]) * .82 + tan[-1] * R[-1] * .1
        verts = np.vstack([verts, inner, centre[None]])
        k = np.arange(sides)
        ring = np.stack((c - sides + k, c - sides + (k + 1) % sides, c + (k + 1) % sides, c + k), -1)
        fan = np.stack((c + k, c + (k + 1) % sides, np.full(sides, c + sides), np.full(sides, c + sides)), -1)
        faces = np.vstack([faces, ring, fan])
        bark = np.vstack([bark, bark[-sides:] * [1, 1, 1], bark[-1:]])
        girth = np.r_[girth, np.full(sides + 1, R[-1])]
        cutface = np.r_[cutface, np.full(sides, .6), 1.]
    else:
        c = len(verts)
        verts = np.vstack([verts, (P[-1] + tan[-1] * R[-1] * cap)[None]])
        k = np.arange(sides)
        fan = np.stack((c - sides + k, c - sides + (k + 1) % sides, np.full(sides, c), np.full(sides, c)), -1)
        faces = np.vstack([faces, fan])
        bark = np.vstack([bark, bark[-1:]])
        girth = np.r_[girth, R[-1]]
        cutface = np.r_[cutface, 0.]
    return verts, faces, bark, girth, cutface
