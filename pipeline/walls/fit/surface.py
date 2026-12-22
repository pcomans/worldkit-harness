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
        triangles = mesh["triangles"].astype("i")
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
