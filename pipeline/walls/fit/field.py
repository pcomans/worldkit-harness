"""Research inputs only. XY metres east/north, Z above the simulation datum. No reference imports."""

import ctypes as ct
import functools
import json
import os
from pathlib import Path

import numpy as np
import shapely as sh
import tifffile
from scipy.ndimage import map_coordinates

home = Path(__file__).resolve().parent
root = home.parent


def read(p):
    return json.loads(Path(p).read_text())


def save(p, x):
    Path(p).write_text(json.dumps(x, allow_nan=False))


def ledger(k):
    return read(home / "ledger" / (k + ".json"))


tiles = ledger("tilexy")
order = (root / "order").read_text().split()
policy = read(home / "protocol/run.json")
train, test = policy["development"], policy["reserved"]
if policy.get("build"):
    if not order or order != train or test or not policy.get("transfer"):
        raise ValueError("A regular survey build must use the complete place")
elif order != train + test or not train or not test:
    raise ValueError("order does not match the staged split")


def fitting_tiles():
    if os.environ.get("UNLOCK_STUDY") == "yes":
        if not (home / "protocol/freeze.json").is_file():
            raise RuntimeError("Select and freeze policy first")
        return order
    return train


ex, ny = np.array(read(root / "scale.json")) * 0.000004491576420597607
lib = ct.CDLL(str(home / "distance.so"))
P, I, D = ct.c_void_p, ct.c_int, ct.c_double
lib.nearest.argtypes = [P, I, D, D, D, I, I, D, P, P, P, P]
lib.nearest.restype = None
lib.across.argtypes = [P, I, D, D, D, I, I, I, I, P]
lib.across.restype = None


def nearest(lines, origin, step, w, h, width):
    l = np.ascontiguousarray(lines, dtype="d").reshape(-1, 5)
    d = np.full((h, w), np.inf, "f")
    i = np.full((h, w), -1, "i")
    s = np.full_like(d, np.nan)
    u = s.copy()
    lib.nearest(
        l.ctypes.data,
        len(l),
        *origin,
        step,
        w,
        h,
        width,
        d.ctypes.data,
        i.ctypes.data,
        s.ctypes.data,
        u.ctypes.data,
    )
    return d, i, s, u


def sidecross(lines, origin, step, w, h, axis, span):
    l = np.ascontiguousarray(lines, dtype="d").reshape(-1, 5)
    c = np.zeros((h, w), bool)
    lib.across(l.ctypes.data, len(l), *origin, step, w, h, axis, span, c.ctypes.data)
    return c


def bump(field, truth, axis, n):
    e = field - truth
    r = np.abs(np.roll(e, n, axis) + np.roll(e, -n, axis) - 2 * e)
    v = r if not axis else r.T
    v[:n] = np.nan
    v[-n:] = np.nan
    return r


@functools.lru_cache(1)
def maplines():
    w = ledger("walls")
    a = np.array(
        [
            [*p, *q, i]
            for i, r in enumerate(w.values())
            for p, q in zip(r["line"], r["line"][1:])
        ],
        "d",
    )
    return w, a


def around(tile, half=632):
    a = maplines()[1]
    t = np.array(tiles[tile])
    p = a[:, :4].reshape(-1, 2, 2)
    return a[((p.min(1) <= t + half) & (p.max(1) >= t - half)).all(axis=1)]


def origin(tile):
    return np.array(tiles[tile], float)


@functools.lru_cache(8)
def raster(tile):
    a = tifffile.memmap(root / tile / "place/terrain.tif", mode="r")
    assert a.shape == (round(1398 / ny), round(1398 / ex))
    return a


def interpolate(a, coords):
    # Reject the full bilinear footprint before mixing. A small weight
    # on a no-data sentinel can still yield a plausible height.
    y, x = coords
    iy = np.clip(np.floor(y).astype(int), 0, a.shape[0] - 2)
    ix = np.clip(np.floor(x).astype(int), 0, a.shape[1] - 2)
    valid = np.ones_like(x, dtype=bool)
    for i, j in ((0, 0), (0, 1), (1, 0), (1, 1)):
        z = a[iy + i, ix + j]
        valid &= np.isfinite(z) & (z >= -900)
    result = map_coordinates(a, coords, order=1, mode="constant", cval=np.nan)
    result[~valid] = np.nan
    return result


def sample(tile, xy):
    """Values relative to simulation datum including 30 m offset. Honor unknown and no coverage."""
    a = raster(tile)
    b, w = a.shape
    x, y = (xy - origin(tile)).reshape(-1, 2).T
    values = interpolate(a, [-y / ny + b * 0.5 - 0.5, x / ex + w * 0.5 - 0.5])
    return values.reshape(xy.shape[:-1]) + np.float32(30)


def rectangle(tile, x0, y0, w, h, step):
    a = raster(tile)
    rows, cols = a.shape
    cx, cy = tiles[tile]
    x = (x0 - cx + step * np.arange(w)) / ex + cols * 0.5 - 0.5
    y = -(y0 - cy + step * np.arange(h)) / ny + rows * 0.5 - 0.5
    r = interpolate(a, np.meshgrid(y, x, indexing="ij"))
    return r + np.float32(30)


def footprints(tile):
    # Filter strictly for supplied plan features. The small plan offset is from the local OSM serialization.
    data = read(root / tile / "r6/features.json")["ways"]
    base = origin(tile)
    buildings = []
    spans = []
    for tags, points, k, inner in data:
        if tags.get("building") not in (None, "no") or tags.get("man_made") == "pier":
            if len(points) < 3:
                continue
            geom = sh.Polygon(
                np.array(points) + base,
                [np.array(x) + base for x in inner if len(x) > 2],
            )
            if not geom.is_valid:
                geom = sh.make_valid(geom)
            if tags.get("man_made") == "pier":
                spans.append(geom)
            else:
                buildings.append((k, geom))
    for k, line, w in read(root / tile / "r6/spans.json"):
        spans.append(
            sh.LineString(np.array(line) + base).buffer(w * 0.5, cap_style="flat")
        )
    return buildings, spans


def mask(geoms, lo, shape, step):
    out = np.zeros(shape, bool)
    Y, X = lo[1] + step * np.arange(shape[0]), lo[0] + step * np.arange(shape[1])
    for a in geoms:
        if a.is_empty:
            continue
        x0, y0, x1, y1 = a.bounds
        i = np.searchsorted(X, [x0, x1])
        j = np.searchsorted(Y, [y0, y1])
        i[1] = min(i[1] + 1, len(X))
        j[1] = min(j[1] + 1, len(Y))
        if i[0] >= i[1] or j[0] >= j[1]:
            continue
        ix = slice(*i)
        iy = slice(*j)
        sh.prepare(a)
        out[iy, ix] |= sh.intersects_xy(a, X[None, ix], Y[iy, None])
    return out
