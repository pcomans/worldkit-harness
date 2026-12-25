"""Fixed research TIN shared by baseline and treatments. Uses only the mapped plan and synthetic survey."""

import io
import sys
import time

import numpy as np
import triangle
from blocks import blocks, compress, unpack
from field import ex, home, nearest, ny, order, origin, raster, save

folder = home / "geometry/base"


def writez(path, **kw):
    with io.BytesIO() as f:
        np.savez(f, **kw)
        compress(path, np.frombuffer(f.getbuffer(), "u1"))


def readz(path):
    with np.load(io.BytesIO(unpack(path, "u1"))) as f:
        return dict(f)


def support_dem(tile, p):
    # Refuse bilinear samples containing even one no-data corner.
    a = raster(tile)
    b, w = a.shape
    x, y = ((p - origin(tile)) / [ex, -ny] + [w / 2 - 0.5, b / 2 - 0.5]).T
    m = (x >= 0) & (x < w - 1) & (y >= 0) & (y < b - 1)
    ix = np.clip(np.floor(x).astype("i"), 0, w - 2)
    iy = np.clip(np.floor(y).astype("i"), 0, b - 2)
    h = np.zeros(len(p), "d")
    for dx, dy in [(0, 0), (0, 1), (1, 0), (1, 1)]:
        z = a[iy + dy, ix + dx]
        m &= (z != -9999.0) & np.isfinite(z)
        h += z * (1 - abs(x - ix - dx)) * (1 - abs(y - iy - dy))
    h[~m] = np.nan
    return h + 30.0


def height(p):
    # Common seams use a deterministic, 30 m partition of the recorded survey overlap.
    p = np.asarray(p)
    shape = p.shape[:-1]
    p = p.reshape(-1, 2)
    if not len(p):
        return np.empty(shape, "f")
    lo = p.min(0)
    hi = p.max(0)
    z = np.zeros(len(p), "d")
    wt = z.copy()
    for tile in order:
        c = origin(tile)
        if np.any((c + 615 < lo) | (c - 615 > hi)):
            continue
        weight = np.prod(np.clip((615 - abs(p - c)) / 30.0, 0.0, 1.0), axis=1)
        i = np.flatnonzero(weight > 0.0)
        if not len(i):
            continue
        h = support_dem(tile, p[i])
        valid = np.isfinite(h)
        z[i[valid]] += weight[i[valid]] * h[valid]
        wt[i[valid]] += weight[i[valid]]
    return (
        np.divide(z, wt, out=np.full_like(z, np.nan), where=wt > 0)
        .astype("f")
        .reshape(shape)
    )


def settle(tri, key, fixed=None):
    """Decide every tie of a Delaunay mesh by position alone.

    Where four neighbouring points lie on one circle, as on any grid, both
    diagonals are equally good, and which one the triangulator takes hangs on
    points far away. Take the one from the westernmost point, the southernmost
    of those, and start each triangle at such a point. `key`: whole-number
    coordinates; `fixed`: edges that must stay."""
    tri = np.array(tri, dtype="i8")
    key = np.asarray(key).astype("i8")
    n = len(key)
    rank = np.empty(n, "i8")
    rank[np.lexsort((key[:, 1], key[:, 0]))] = np.arange(n)
    held = np.empty(0, "i8")
    if fixed is not None and len(fixed):
        e = np.sort(np.asarray(fixed).astype("i8"), 1)
        held = e[:, 0] * n + e[:, 1]

    def off_circle(a, b, c, d, kind):
        q = key[[a, b, c]].astype(kind) - key[d].astype(kind)
        x, y = q[..., 0], q[..., 1]
        z = x * x + y * y
        p = (
            x[0] * (y[1] * z[2] - y[2] * z[1]),
            -y[0] * (x[1] * z[2] - x[2] * z[1]),
            z[0] * (x[1] * y[2] - x[2] * y[1]),
        )
        return p[0] + p[1] + p[2], abs(p[0]) + abs(p[1]) + abs(p[2])

    while True:
        u, v = tri.ravel(), np.roll(tri, -1, 1).ravel()
        code = np.minimum(u, v) * n + np.maximum(u, v)
        order = np.argsort(code, kind="stable")
        twin = np.flatnonzero(code[order][1:] == code[order][:-1])
        i, j = order[twin], order[twin + 1]
        a, b = u[i], v[i]
        c, d = (np.roll(tri, -2, 1).ravel()[k] for k in (i, j))
        wrong = np.minimum(rank[a], rank[b]) > np.minimum(rank[c], rank[d])
        if len(held):
            wrong &= ~np.isin(code[i], held)
        w = np.flatnonzero(wrong)
        off, size = off_circle(a[w], b[w], c[w], d[w], float)
        w = w[abs(off) <= 1.0e-12 * size]
        # Whole numbers of any size: a near miss is not a tie.
        off, _ = off_circle(a[w], b[w], c[w], d[w], object)
        w = w[np.asarray(off == 0, bool)]
        if not len(w):
            break
        # A triangle takes part in one change at a time.
        f, g = i[w] // 3, j[w] // 3
        first = np.full(len(tri), len(w))
        np.minimum.at(first, f, np.arange(len(w)))
        np.minimum.at(first, g, np.arange(len(w)))
        go = (first[f] == np.arange(len(w))) & (first[g] == np.arange(len(w)))
        w, f, g = w[go], f[go], g[go]
        tri[f] = np.c_[c[w], a[w], d[w]]
        tri[g] = np.c_[c[w], d[w], b[w]]
    start = rank[tri].argmin(1)[:, None]
    return np.take_along_axis(tri, (start + np.arange(3)) % 3, 1)


def topology(lo, width, lines):
    n = int(width * 4) + 1
    lines = lines.reshape(-1, 5)
    if len(lines):
        dist, index, side, frac = nearest(lines, lo, 0.25, n, n, 8.0)
        keep = dist <= 1.50
        keep[::2, ::2] |= dist[::2, ::2] <= 6.0
        keep[::4, ::4] = True
        y, x = np.where(keep)
        d = dist[keep]
        a = index[keep]
        s = side[keep]
        t = frac[keep]
        p = np.c_[x, y] * 0.25 + lo
        mesh = triangle.triangulate({"vertices": p}, "Q")
        assert np.array_equal(mesh["vertices"], p)
        triangles = settle(mesh["triangles"], np.c_[x, y]).astype("i")
        mask = np.flatnonzero(a >= 0)
        return {
            "xy": p,
            "tri": triangles,
            "near": mask.astype("i"),
            "index": a[mask],
            "distance": d[mask],
            "side": s[mask],
            "frac": t[mask],
        }
    q = int(width) + 1
    y, x = np.mgrid[0:q, 0:q]
    p = np.c_[x.ravel(), y.ravel()] + lo
    index = np.arange(q * q, dtype="i").reshape(q, q)[:-1, :-1].ravel()
    t = np.concatenate([index[:, None] + [0, 1, q + 1], index[:, None] + [q + 1, q, 0]])
    empty = np.empty(0, "i")
    return {
        "xy": p,
        "tri": t.astype("i"),
        "near": empty,
        "index": empty,
        "distance": empty.astype("f"),
        "side": empty.astype("f"),
        "frac": empty.astype("f"),
    }


def worldmesh(a, z=None):
    if z is None:
        z = a["height"]
    t = a["tri"]
    xyz = np.column_stack([a["xy"], z])
    if not np.isfinite(z).all():
        t = t[np.isfinite(z)[t].all(1)]
    return xyz[t]


def unpack_mesh(k):
    return dict(readz(folder / (k + ".zst")), key=k)


def build(tile, lines):
    output = folder / (tile + ".json")
    metrics = []
    start = time.time()
    if output.exists():
        return
    bbox = lines[:, :4].reshape(-1, 2, 2)
    c = origin(tile)
    a = lines[((bbox.min(1) <= c + 609) & (bbox.max(1) >= c - 609)).all(1)]
    bbox = a[:, :4].reshape(-1, 2, 2)
    mn = bbox.min(1)
    mx = bbox.max(1)
    for k, lo, hi in blocks(tile):
        out = folder / (k + ".zst")
        if out.exists():
            s = unpack_mesh(k)
        else:
            u = a[((mn <= hi + 8.1) & (mx >= lo - 8.1)).all(1)]
            s = topology(lo, 200, u)
            z = height(s["xy"])
            assert not (np.isfinite(z) & ((z < -500) | (z > 2500))).any(), k
            s["height"] = z
            writez(out, **s)
        p = s["xy"]
        t = s["tri"]
        h = s["height"]
        metrics.append(
            {
                "key": k,
                "x0": float(lo[0]),
                "y0": float(lo[1]),
                "vertices": len(p),
                "faces": len(t),
                "wallNodes": len(s["near"]),
                "unsupported": int((~np.isfinite(h)).sum()),
            }
        )
    save(output, metrics)
    print(
        time.strftime("%H:%M:%S"),
        tile,
        "%.2fs" % (time.time() - start),
        "v",
        sum(q["vertices"] for q in metrics),
        "near",
        sum(q["wallNodes"] for q in metrics),
        "unknown",
        sum(q["unsupported"] for q in metrics),
        flush=True,
    )


if __name__ == "__main__":
    plan = np.load(home / "graphs/plan.npz")
    raw = plan["raw"]
    lines = np.c_[raw, np.arange(len(raw))]
    for tile in sys.argv[1:] or order:
        build(tile, lines)
