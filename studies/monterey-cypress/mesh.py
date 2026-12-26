"""Tubes for the limbs, with Monterey cypress bark carved into the geometry.

Pure NumPy. Each limb becomes a ring-by-ring quad tube. On the trunk and
thick limbs the bark's fibrous ridges and furrows are cut into the surface.
The same pattern is stored per vertex (`fissure`: the furrows, `plate`: which
strip of the ridges, `bark`: how old the bark is) so the material colours
what the geometry shows.
"""
from math import pi

import numpy as np


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


# ---- noise ------------------------------------------------------------

def _hash(ix, iy, iz, salt):
    h = (ix.astype(np.int64) * 73856093) ^ (iy.astype(np.int64) * 19349663) ^ (iz.astype(np.int64) * 83492791)
    h = (h ^ (salt * 2654435761)) & 0xFFFFFFFF
    h = (h * 2246822519) & 0xFFFFFFFF
    h ^= h >> 13
    h = (h * 3266489917) & 0xFFFFFFFF
    h ^= h >> 16
    return h


def voronoi(q, salt=0):
    """F1, F2 and the nearest cell's random value for 3D points q (N,3),
    one cell per unit."""
    c = np.floor(q).astype(np.int64)
    f1 = np.full(len(q), 9.)
    f2 = np.full(len(q), 9.)
    idv = np.zeros(len(q))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                cx, cy, cz = c[:, 0] + dx, c[:, 1] + dy, c[:, 2] + dz
                h = _hash(cx, cy, cz, salt)
                jx = (h & 1023) / 1023.
                jy = ((h >> 10) & 1023) / 1023.
                jz = ((h >> 20) & 1023) / 1023.
                fx = cx + .1 + .8 * jx - q[:, 0]
                fy = cy + .1 + .8 * jy - q[:, 1]
                fz = cz + .1 + .8 * jz - q[:, 2]
                d = np.sqrt(fx * fx + fy * fy + fz * fz)
                nearer = d < f1
                f2 = np.where(nearer, f1, np.minimum(f2, d))
                idv = np.where(nearer, ((h >> 4) & 4095) / 4095., idv)
                f1 = np.where(nearer, d, f1)
    return f1, f2, idv


def value_noise(q, salt=0):
    """Smooth value noise in [-1, 1]."""
    c = np.floor(q).astype(np.int64)
    f = q - c
    w = f * f * (3 - 2 * f)
    out = 0.
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                h = _hash(c[:, 0] + dx, c[:, 1] + dy, c[:, 2] + dz, salt)
                v = (h & 65535) / 32767.5 - 1
                wx = w[:, 0] if dx else 1 - w[:, 0]
                wy = w[:, 1] if dy else 1 - w[:, 1]
                wz = w[:, 2] if dz else 1 - w[:, 2]
                out = out + v * wx * wy * wz
    return out


def fbm(q, octaves=4, salt=0):
    out, amp, tot = 0., 1., 0.
    for o in range(octaves):
        out = out + amp * value_noise(q * 2 ** o, salt + 17 * o)
        tot += amp
        amp *= .5
    return out / tot


def contour_distance(q, salt, octaves=3, eps=.02):
    """Approximate distance (in q units) to the zero contour of fbm noise:
    |n| / |grad n|, so the bands it draws keep an even width."""
    n = fbm(q, octaves, salt)
    g = np.stack([(fbm(q + e, octaves, salt) - n) / eps for e in np.eye(3) * eps], -1)
    return np.abs(n) / np.maximum(np.linalg.norm(g, axis=-1), .05)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---- bark -------------------------------------------------------------

def twist(s, R, salt):
    """The grain's slow spiral round a stem (radians at arc length s)."""
    return s * (.06 + .05 * (salt % 3)) / np.maximum(R, .05)


def bark_relief(R, a, s, thick, salt):
    """Depth to cut (metres, >= 0) and the colour attributes.

    The pattern lives in a 3D space wrapped around the limb: (R cos a,
    R sin a, s), so it closes around the circumference without a seam. R
    is a smoothed radius so the pattern does not swim with the
    displacement; thick in [0, 1] is how old the bark is.

    Monterey cypress bark is thin and fibrous: narrow, long ridges that
    interlace (they part and join every few decimetres) between shallow
    furrows, twisting slowly round the trunk, the ridge tops in long
    fibrous strips that loosen and peel, with no cross-cracks."""
    thick = np.broadcast_to(thick, np.shape(R)).astype(float)
    width = (.012 + .03 * thick)[:, None]           # ridge spacing, metres
    a = a + twist(s, R, salt)
    p = np.stack([R * np.cos(a), R * np.sin(a), s], axis=-1)
    warp = np.stack([fbm(p / (width * np.array([3., 3., 20.])), 2, salt + 5 + k) for k in range(3)], -1) * .7 * width
    # Two families of long furrows: zero contours of noise stretched far up
    # the stem, so ridges run long and now and then fork and join.
    q = (p + warp) / (width * np.array([1., 1., 13.]))
    f1 = 1 - smoothstep(0., 1., contour_distance(q, salt, octaves=2) / .3)
    q2 = (p + warp * 1.4) / (width * np.array([1.3, 1.3, 19.]))
    f2 = 1 - smoothstep(0., 1., contour_distance(q2, salt + 31, octaves=2) / .22)
    furrow = np.maximum(f1, .75 * f2) ** 1.1
    # Fibres: fine streaks running along the stem.
    fibre = fbm(p / np.array([.0035, .0035, .09]), 2, salt + 9)
    # Strips of the ridge tops, loosening at their ends.
    _, _, strip = voronoi(p / (width * np.array([1.2, 1.2, 9.])), salt + 2)
    lift = smoothstep(.55, .95, strip) * (1 - furrow)
    depth = (.002 + .019 * thick) * furrow \
        + .0022 * (.4 + thick) * (.5 + .5 * fibre) * (1 - furrow) \
        - .003 * thick * lift
    fissure = np.clip(furrow, 0, 1)
    return np.maximum(depth + .004 * thick, 0), fissure, strip


# ---- tubes ------------------------------------------------------------

def resample(pts, rad, ds):
    """Catmull-Rom resample a polyline to spacing ds."""
    pts = np.asarray(pts, float)
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    arc = np.r_[0, np.cumsum(seg)]
    L = arc[-1]
    n = max(2, int(np.ceil(L / ds)) + 1)
    s = np.linspace(0, L, n)
    i = np.clip(np.searchsorted(arc, s, side='right') - 1, 0, len(pts) - 2)
    t = ((s - arc[i]) / np.maximum(seg[i], 1e-9))[:, None]
    p0 = pts[np.maximum(i - 1, 0)]
    p1 = pts[i]
    p2 = pts[i + 1]
    p3 = pts[np.minimum(i + 2, len(pts) - 1)]
    out = .5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3)
    r = np.interp(s, arc, rad)
    return out, r, s


def frames(c):
    tan = np.gradient(c, axis=0)
    tan = unit(tan + 1e-12)
    ref = np.array([0., 0., 1.]) if abs(tan[0, 2]) < .9 else np.array([1., 0., 0.])
    nrm = []
    v = unit(ref - np.dot(ref, tan[0]) * tan[0])
    for d in tan:
        v = unit(v - np.dot(v, d) * d)
        nrm.append(v)
    nrm = np.array(nrm)
    return tan, nrm, np.cross(tan, nrm)


class TubeBuilder:
    """Accumulates tubes into one mesh."""

    def __init__(self, carve=True):
        self.V, self.F, self.UV, self.A, self.P = [], [], [], [], []
        self.count = 0
        self.carve = carve

    def tube(self, pts, rad, bark=0., collar=0., cap=True, lobes=None, salt=0,
             detail=1., end='cone', collar_at=0., fork=None):
        """A limb. `collar` swells it where it leaves its parent, `collar_at`
        metres along (the parent's radius); `end` closes it in a 'cone' (a
        growing tip), a 'flat' cut face inside a callus rim, or a low 'dome'
        (a bole inside the stems it carries); `fork` = (azimuths, z_top,
        length) swells the top of a bole out towards the stems it parts
        into, as a union does."""
        rmax = float(np.max(rad))
        carved = self.carve and bark > .25 and rmax > .05
        if carved:
            # Fine enough to cut the trunk's fissures; limbs get by with less.
            fine = .009 if rmax > .15 else .012
            n = int(np.clip(round(2 * pi * rmax / (fine / detail)), 24, 560))
            ds = 2 * fine / detail
        else:
            n = int(np.clip(round(2 * pi * rmax / (.014 / detail)), 6, 64))
            ds = float(np.clip(rmax * 1.6, .03, .3))
        c, r, s = resample(pts, rad, ds)
        if len(c) < 2:
            return
        if collar:
            # The swelling where a branch leaves its parent.
            r = r * (1 + collar * np.exp(-np.maximum(s - collar_at, 0) / (2.5 * r[0] + .01)))
        if end == 'flat':
            # Woundwood rolls over the edge of a cut.
            r = r * (1 + .12 * np.exp(-(s[-1] - s) / (.6 * r[-1] + .005)))
        tan, nrm, bin_ = frames(c)
        a = np.linspace(0, 2 * pi, n, endpoint=False)
        R = np.broadcast_to(r[:, None], (len(c), n)).copy()
        if lobes is not None:
            # Root flare: buttresses towards each root, fading up the stem.
            az, z0 = lobes
            ang = np.arctan2(np.einsum('ij,j->i', nrm, [0, 1, 0])[:, None] * np.cos(a)
                             + np.einsum('ij,j->i', bin_, [0, 1, 0])[:, None] * np.sin(a),
                             np.einsum('ij,j->i', nrm, [1, 0, 0])[:, None] * np.cos(a)
                             + np.einsum('ij,j->i', bin_, [1, 0, 0])[:, None] * np.sin(a))
            lob = np.zeros_like(R)
            for k in az:
                d = np.angle(np.exp(1j * (ang - k)))
                lob = np.maximum(lob, np.exp(-d * d / .12))
            fade = np.exp(-np.maximum(c[:, 2] - z0, 0) / .45)[:, None]
            R = R * (1 + .55 * lob * fade - .08 * fade)
        if fork is not None:
            az, z_top, length = fork
            ang = np.arctan2(np.einsum('ij,j->i', nrm, [0, 1, 0])[:, None] * np.cos(a)
                             + np.einsum('ij,j->i', bin_, [0, 1, 0])[:, None] * np.sin(a),
                             np.einsum('ij,j->i', nrm, [1, 0, 0])[:, None] * np.cos(a)
                             + np.einsum('ij,j->i', bin_, [1, 0, 0])[:, None] * np.sin(a))
            lob = np.zeros_like(R)
            for k in az:
                d = np.angle(np.exp(1j * (ang - k)))
                lob = np.maximum(lob, np.exp(-d * d / .5))
            u = np.clip((c[:, 2] - (z_top - length)) / length, 0, 1)[:, None]
            R = R * (1 + .16 * lob * u * u * (3 - 2 * u))
        A = np.zeros((len(c), n, 3), np.float32)
        A[..., 2] = bark
        # The bark's own coordinates, wrapped round the limb along its
        # grain: the material's fibres follow every limb without a seam.
        Rw = np.broadcast_to((r * .5 + np.median(r) * .5)[:, None], R.shape)
        aw = a[None, :] + twist(s[:, None], Rw, salt)
        P = np.stack([Rw * np.cos(aw), Rw * np.sin(aw),
                      np.broadcast_to(s[:, None] + salt * 3.7, R.shape)], -1).reshape(-1, 3)
        if carved:
            ss = np.broadcast_to(s[:, None], R.shape).ravel()
            aa = np.broadcast_to(a[None, :], R.shape).ravel()
            Rs = np.broadcast_to((r * .5 + np.median(r) * .5)[:, None], R.shape).ravel()
            thick = float(np.clip(bark, 0, 1)) * np.clip(Rs / .35, .35, 1.)
            depth, fis, plate = bark_relief(Rs, aa, ss, thick, salt)
            fade_tip = np.broadcast_to(np.clip(r / .06 - .6, 0, 1)[:, None], R.shape).ravel()
            R = np.maximum(R - (depth * fade_tip).reshape(R.shape), R * .7)
            A[..., 0] = (fis * fade_tip).reshape(R.shape)
            A[..., 1] = plate.reshape(R.shape)
        else:
            A[..., 1] = (salt * .618) % 1
        verts = c[:, None, :] + R[:, :, None] * (np.cos(a)[None, :, None] * nrm[:, None, :]
                                                 + np.sin(a)[None, :, None] * bin_[:, None, :])
        m = len(c)
        idx = np.arange(m * n).reshape(m, n)
        nxt = np.roll(idx, -1, axis=1)
        f = np.stack([idx[:-1], nxt[:-1], nxt[1:], idx[1:]], axis=-1).reshape(-1, 4)
        circ = np.median(r) * 2 * pi
        u = np.linspace(0, circ, n + 1)
        # UVs per face corner (the seam gets its own u = circ).
        uu = np.broadcast_to(u[None, :], (m, n + 1))
        vv = np.broadcast_to(s[:, None], (m, n + 1))
        uvgrid = np.stack([uu, vv], -1)
        uvf = np.stack([uvgrid[:-1, :-1], uvgrid[:-1, 1:], uvgrid[1:, 1:], uvgrid[1:, :-1]], axis=2).reshape(-1, 4, 2)
        verts = verts.reshape(-1, 3)
        A = A.reshape(-1, 3)
        if cap:
            # Close the end with rings beyond the last one: (offset along
            # the limb, radius), both in the end's radius.
            rings = {'cone': [(.7, .08)],
                     'flat': [(.03, .84), (-.01, .72), (-.025, .05)],
                     'dome': [(.06, .9), (.1, .66), (.13, .36), (.14, .05)]}[end]
            ring_edge = R[-1] if end != 'cone' else r[-1]
            last = idx[-1]
            s0 = s[-1]
            for k, (off, rad_k) in enumerate(rings):
                ring = c[-1] + tan[-1] * r[-1] * off + (ring_edge * rad_k)[..., None] * (
                    np.cos(a)[:, None] * nrm[-1] + np.sin(a)[:, None] * bin_[-1])
                verts = np.vstack([verts, ring])
                a_k = A[-n:].copy()
                if end == 'flat' and k:
                    a_k[:, :2] = 0      # the cut face: bare wood, no fissures
                    a_k[:, 2] = -1      # (marks the wound for the material)
                A = np.vstack([A, a_k])
                P = np.vstack([P, P[-n:]])
                f = np.vstack([f, np.stack([last, np.roll(last, -1), np.roll(last, -1) + n, last + n], -1)])
                s1 = s0 + r[-1] * .3
                uvc = np.stack([np.stack([u[:-1], np.full(n, s0)], -1), np.stack([u[1:], np.full(n, s0)], -1),
                                np.stack([u[1:], np.full(n, s1)], -1), np.stack([u[:-1], np.full(n, s1)], -1)], 1)
                uvf = np.concatenate([uvf, uvc])
                last = last + n
                s0 = s1
        self.V.append(verts)
        self.F.append(f + self.count)
        self.UV.append(uvf)
        self.A.append(A)
        self.P.append(P)
        self.count += len(verts)

    def arrays(self):
        if not self.V:
            return None
        return (np.concatenate(self.V), np.concatenate(self.F), np.concatenate(self.UV),
                np.concatenate(self.A), np.concatenate(self.P).astype(np.float32))
