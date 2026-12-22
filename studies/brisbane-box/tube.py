"""Swept tubes and curve helpers in NumPy. Metres."""
from math import pi

import numpy as np


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def spline(points, radii, spacing):
    """Catmull-Rom through the points, resampled to a target spacing.

    `spacing` may be a function of radius, so thick wood gets more rings."""
    p = np.asarray(points, float)
    r = np.asarray(radii, float)
    if len(p) < 2:
        return p, r
    ext = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    out, rad = [p[:1]], [r[:1]]
    for i in range(len(p) - 1):
        h = spacing(max(r[i], r[i + 1])) if callable(spacing) else spacing
        n = max(1, int(np.ceil(seg[i] / h)))
        t = np.linspace(0, 1, n + 1)[1:, None]
        a, b, c, d = ext[i], ext[i + 1], ext[i + 2], ext[i + 3]
        q = .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)
        out.append(q)
        rad.append(r[i] + (r[i + 1] - r[i]) * t[:, 0])
    return np.vstack(out), np.concatenate(rad)


def frames(centers, first=None):
    """Tangents and parallel-transported normals along a polyline."""
    tan = unit(np.gradient(centers, axis=0)) if len(centers) > 1 else np.array([[0, 0, 1.]])
    t = first if first is not None else (np.array([1., 0, 0]) if abs(tan[0, 0]) < .9 else np.array([0, 1., 0]))
    normals = []
    for d in tan:
        t = unit(t - np.dot(t, d) * d)
        normals.append(t)
    normals = np.array(normals)
    return tan, normals, np.cross(tan, normals)


def tube(centers, radii, sides, shape=None, cap=False, phase=0.):
    """Rings of `sides` vertices; quads between rings.

    shape(angle[n], arc[m]) -> radial factor (m, n), for buttresses and wobble.
    Returns verts (V,3), quads (F,4), and per-vertex angle and arc length."""
    tan, nor, bi = frames(centers)
    a = phase + np.arange(sides) * (2 * pi / sides)
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(centers, axis=0), axis=1))]
    rr = radii[:, None] * (shape(a, arc) if shape is not None else 1.)
    rr = np.broadcast_to(rr, (len(centers), sides))
    v = centers[:, None, :] + rr[:, :, None] * (np.cos(a)[None, :, None] * nor[:, None, :]
                                                + np.sin(a)[None, :, None] * bi[:, None, :])
    m = len(centers)
    i = np.arange(m - 1)[:, None] * sides + np.arange(sides)[None, :]
    j = np.where(np.arange(sides) == sides - 1, i - sides + 1, i + 1)
    quads = np.stack([i, j, j + sides, i + sides], -1).reshape(-1, 4)
    verts = v.reshape(-1, 3)
    ang = np.broadcast_to(a, (m, sides)).reshape(-1)
    s = np.broadcast_to(arc[:, None], (m, sides)).reshape(-1)
    rad = rr.reshape(-1)
    tris = np.zeros((0, 3), int)
    if cap:
        c = len(verts)
        verts = np.vstack([verts, centers[-1] + tan[-1] * radii[-1] * .25])
        last = (m - 1) * sides + np.arange(sides)
        tris = np.stack([last, np.roll(last, -1), np.full(sides, c)], -1)
        ang = np.r_[ang, 0]
        s = np.r_[s, arc[-1]]
        rad = np.r_[rad, 0]
    return dict(verts=verts, quads=quads, tris=tris, angle=ang, arc=s, radius=rad)


class Builder:
    """Accumulates verts, polygons and per-vertex attributes for one mesh."""

    def __init__(self):
        self.verts, self.polys, self.mat, self.attr = [], [], [], {}
        self.count = 0
        self.face_attr = {}

    def add(self, verts, polys, mat=0, **attrs):
        verts = np.asarray(verts, float)
        n = len(verts)
        for p in polys:
            p = np.asarray(p, int)
            if len(p):
                self.polys.append(p + self.count)
                self.mat.append(np.full(len(p), mat))
        for k, v in attrs.items():
            v = np.asarray(v, float)
            if v.ndim == 0:
                v = np.full(n, float(v))
            elif v.ndim == 1 and len(v) == 3 and n != 3 and k.endswith('_v'):
                v = np.broadcast_to(v, (n, 3))
            self.attr.setdefault(k, []).append((self.count, v))
        self.verts.append(verts)
        self.count += n

    def arrays(self):
        V = np.concatenate(self.verts) if self.verts else np.zeros((0, 3))
        attrs = {}
        for k, parts in self.attr.items():
            shape = parts[0][1].shape[1:]
            a = np.zeros((len(V),) + shape)
            for start, v in parts:
                a[start:start + len(v)] = v
            attrs[k] = a
        return V, self.polys, self.mat, attrs
