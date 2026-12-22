"""Tube meshes for the trunk, limbs, shoots and roots. Pure NumPy.

Each branch is one tube along a smoothed path. A side branch starts on its
parent's axis, buried, and swells into a collar where it leaves the parent
wood. The trunk flares into buttresses over its roots. Leafy shoots run on
past the last node through their leaves and end in a pointed terminal bud.
"""
from math import pi

import numpy as np

from growth import LIMB, ROOT, SHOOT, TRUNK, UP, children_of, unit


def hermite(pts, rad, per):
    """Catmull-Rom through pts, `per` samples per segment (an array)."""
    n = len(pts)
    tan = np.gradient(pts, axis=0)
    out_p, out_r = [pts[:1]], [rad[:1]]
    for i in range(n - 1):
        t = np.linspace(0, 1, per[i] + 1)[1:, None]
        h00, h10 = 2*t**3 - 3*t**2 + 1, t**3 - 2*t**2 + t
        h01, h11 = -2*t**3 + 3*t**2, t**3 - t**2
        out_p.append(h00*pts[i] + h10*tan[i] + h01*pts[i+1] + h11*tan[i+1])
        out_r.append(rad[i] + (rad[i+1] - rad[i])*t[:, 0])
    return np.concatenate(out_p), np.concatenate(out_r)


def frames(c):
    tan = unit(np.gradient(c, axis=0))
    ref = np.array([1., 0, 0]) if abs(tan[0, 2]) > .9 else UP
    nrm = []
    t = unit(np.cross(tan[0], ref))
    for d in tan:
        t = unit(t - (t @ d)*d)
        nrm.append(t)
    nrm = np.array(nrm)
    return tan, nrm, np.cross(tan, nrm)


class Builder:
    def __init__(self):
        self.v, self.f, self.uv, self.r, self.cut, self.count = [], [], [], [], [], 0

    def tube(self, c, rad, n, phase, shape=None, cap=None, wound=False):
        tan, nrm, bi = frames(c)
        a = np.linspace(0, 2*pi, n, endpoint=False) + phase
        r = rad[:, None] * (shape if shape is not None else 1)
        ring = c[:, None, :] + r[..., None]*(np.cos(a)[None, :, None]*nrm[:, None, :]
                                             + np.sin(a)[None, :, None]*bi[:, None, :])
        m = len(c)
        v = ring.reshape(-1, 3)
        idx = np.arange(m*n).reshape(m, n) + self.count
        nxt = np.roll(idx, -1, 1)
        f = np.stack([idx[:-1], nxt[:-1], nxt[1:], idx[1:]], -1).reshape(-1, 4)
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
        # u in metres around the median girth, v in metres along: a seam
        # only where the tube closes on itself.
        uu = (np.arange(n + 1)/n) * 2*pi*np.median(rad)
        # Duplicate-free UVs per face corner.
        U = np.broadcast_to(uu[None, :], (m, n + 1))
        V = np.broadcast_to(arc[:, None], (m, n + 1))
        uvgrid = np.stack([U, V], -1)
        uvf = np.stack([uvgrid[:-1, :-1], uvgrid[:-1, 1:], uvgrid[1:, 1:], uvgrid[1:, :-1]], 2).reshape(-1, 4, 2)
        self.v.append(v)
        self.f.append(f)
        self.uv.append(uvf)
        self.r.append(np.repeat(rad, n))
        self.cut.append(np.zeros(len(v)))
        self.count += len(v)
        if cap is not None:
            # Close the end on a point (a bud or a rounded stub).
            tip = c[-1] + tan[-1]*cap
            ti = self.count
            self.v.append(tip[None])
            self.r.append(rad[-1:]*.3)
            self.cut.append(np.ones(1) if wound else np.zeros(1))
            self.count += 1
            last = idx[-1]
            tri = np.stack([last, np.roll(last, -1), np.full(n, ti)], -1)
            self.f.append(tri)
            self.uv.append(np.stack([uvgrid[-1, :-1], uvgrid[-1, 1:], uvgrid[-1, :-1] + [0, cap]], 1))

    def arrays(self):
        """Vertices, (flat loops, polygon sizes), per-loop UVs, radii."""
        loops = np.concatenate([f.ravel() for f in self.f])
        sizes = np.concatenate([np.full(len(f), f.shape[1]) for f in self.f])
        uv = np.concatenate([u.reshape(-1, 2) for u in self.uv])
        return (np.concatenate(self.v), (loops, sizes), uv, np.concatenate(self.r),
                np.concatenate(self.cut))


def mesh(tree, chains, shoots, rng):
    pos, parent, radius, kind = tree['pos'], tree['parent'], tree['radius'], tree['kind']
    p = tree['params']
    ch = children_of(parent)
    tip_ext = {int(t): (a, e) for t, a, e in zip(tree['tips'], shoots[1], shoots[2])}
    b = Builder()
    lobes = p['roots']
    lobe_phase = p['phase']
    for path in chains:
        pts = pos[path].copy()
        rad = radius[path].copy()
        start = path[0]
        joined = start != 0      # side branches begin on their parent's axis
        r_par = radius[start] if joined else 0
        if joined:
            rad[0] = rad[1]
        if joined and kind[start] == TRUNK and kind[path[1]] == LIMB:
            # Codominant limbs rise side by side out of the trunk below the
            # fork, so the crotch is a smooth V, not a collar.
            out = pts[min(2, len(pts) - 1)] - pts[0]
            out[2] = 0
            out = unit(out)
            pts[0] = pos[start] - UP*2.4*r_par + out*(r_par - rad[1])*.35
            rad[0] = rad[1]*1.05
            joined = False
        end = path[-1]
        cap = None
        if kind[end] == SHOOT and not ch[end]:
            a, e = tip_ext[int(end)]
            r0 = rad[-1]
            pts = np.vstack([pts, pos[end] + a*e*.5, pos[end] + a*e])
            rad = np.r_[rad, r0*.92, r0*.78]
            cap = .032
        elif kind[end] == ROOT:
            cap = rad[-1]*1.5
        else:
            cap = rad[-1]*.8
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        rmax = rad.max()
        per = np.clip(np.round(seg / np.maximum(rad[:-1]*1.2, .035)), 1, 10).astype(int)
        if kind[path[min(1, len(path)-1)]] == TRUNK:
            per = np.maximum(per, 6)
        c, r = hermite(pts, rad, per)
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
        if joined:
            r = r * (1 + .42*np.exp(-arc/(r_par + 3*rad[1])))
        n = int(np.clip(2*pi*rmax/.011, 5, 72))
        n += n % 2
        a = np.linspace(0, 2*pi, n, endpoint=False)
        shape = None
        if kind[path[min(1, len(path)-1)]] == TRUNK:
            # Buttress lobes over the roots, fading by knee height.
            z = c[:, 2]
            w = np.exp(-np.maximum(z + .1, 0)/.3)
            lob = (np.cos(lobes*(a - lobe_phase)) + 1)**2/4
            r = r * (1 + .55*w)
            shape = 1 + .38*w[:, None]*(lob[None, :] - .4)
        if rmax > .02:
            # Slow fluting and burls, so thick wood is not a perfect pipe.
            ph = rng.uniform(0, 2*pi, 4)
            bump = (.035*np.sin(3*a[None, :] + ph[0] + 1.7*arc[:, None])
                    + .022*np.sin(5*a[None, :] - ph[1] + 3.1*arc[:, None])
                    + .015*np.sin(2*a[None, :] + ph[2] - 5.3*arc[:, None])
                    + .02*np.sin(9.0*arc[:, None] + ph[3]))
            shape = (1 if shape is None else shape) * (1 + bump)
        b.tube(c, r, n, rng.uniform(0, 2*pi), shape, cap)
    for z, az, size, rt, axis in tree.get('scars', []):
        # A small sawn stub nearly grown over: flush with the bark, a
        # slightly oval, uneven rim around a darker face.
        d = np.array([np.cos(az), np.sin(az), rng.uniform(.05, .2)])
        d /= np.linalg.norm(d)
        lip = rng.uniform(.0005, .0015)
        pts = np.array([axis + d*s for s in (.35*rt, .75*rt, rt + .0005, rt + lip, rt + .6*lip)])
        rad = size*np.array([.9, 1., rng.uniform(1.02, 1.06), rng.uniform(.8, .95), rng.uniform(.25, .55)])
        c, r = hermite(pts, rad, np.full(4, 3))
        n = int(np.clip(2*pi*size/.006, 12, 40))
        n += n % 2
        _, nrm, bi = frames(c)
        a = np.linspace(0, 2*pi, n, endpoint=False)
        up = np.arctan2(bi @ UP, nrm @ UP)[:, None]
        ph = rng.uniform(0, 2*pi, 2)
        shape = ((1 + rng.uniform(.05, .12)*np.cos(2*(a[None, :] - up)))
                 * (1 + .1*np.sin(3*a[None, :] + ph[0]) + .06*np.sin(5*a[None, :] + ph[1])))
        b.tube(c, r, n, 0., shape, .002, wound=True)
    return b.arrays()
