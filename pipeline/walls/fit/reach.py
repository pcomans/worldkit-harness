"""Follow only surveyed surfaces past the original collar. The wider graph has no reference inputs."""

import hashlib
import sys
import time

import numpy as np
import shapely as sh
from blocks import blocks
from field import fitting_tiles, home, nearest, origin, read, save
from grade_detail import gridkey
from grade_graph import foldergraph, loadgraph, values
from skin import blockers as obstacles
from skin import sample_surface
from smooth import ease
from surface import unpack_mesh, writez
from treatment import recipe


def raw_input(graph):
    inner, full, outer = 0.08, 17.0, 19.0
    a = values(
        graph,
        limit=8.5,
        negative=0.4,
        full=full,
        inner=inner,
        outer=outer,
        seed=0.19,
        trust=0.5,
        erosion=0.84,
    )
    # Participation varies with the observed support. A plane that continues beyond the final blend still matters for linkage.
    a[:, 8] = (
        graph["free"]
        * ease((graph["distance"] - inner) / 0.28)
        * ease((outer - graph["distance"]) / (outer - full))
    )
    return a


def surrounds(point, lo, upper, lower):
    # Direct fit at a 1 m mesh vertex from four surrounding 1 m cells. Check both extrema.
    x, y = (point - lo).astype("i").T
    if not np.array_equal(np.c_[x, y] + lo, point):
        raise ValueError("coarse summary is for metre vertices")
    if (
        (x <= 0).any()
        or (y <= 0).any()
        or (x >= upper.shape[1]).any()
        or (y >= upper.shape[0]).any()
    ):
        raise ValueError("missing grid")
    i = x[:, None] + [-1, 0, -1, 0]
    j = y[:, None] + [-1, -1, 0, 0]
    lo1 = lower[j, i]
    hi1 = upper[j, i]
    h = (lo1 + hi1) * 0.5
    z = h.mean(1)
    sx = h @ np.array([-0.5, 0.5, -0.5, 0.5])
    sy = h @ np.array([-0.5, -0.5, 0.5, 0.5])
    cross = np.abs(h[:, 0] + h[:, 3] - h[:, 1] - h[:, 2])
    slope = np.hypot(sx, sy)
    spread = np.max(hi1 - lo1, 1)
    # A tilted single surface spans about |sx|+|sy| in each observed square.
    excess = spread - abs(sx) - abs(sy)
    reliable = (
        (hi1 >= lo1).all(1)
        * ease((0.57 - cross) / 0.41)
        * ease((0.85 - slope) / 0.54)
        * ease((0.53 - excess) / 0.34)
    )
    q = np.nan_to_num(0.84 * reliable)
    return np.nan_to_num(np.c_[z, sx, sy, q]).astype("f")


def extensions(mesh, lo, lines):
    # Whole metre lattice, plus 50 cm refinement in the old collar and the original 25 cm infill.
    xy = mesh["xy"]
    v = xy - lo
    j = np.flatnonzero((v == np.floor(v)).all(1))
    if len(j) != 201**2:
        raise ValueError("not a complete TIN")
    d, ids, _, _ = nearest(lines, lo, 1.0, 201, 201, 21.25)
    x, y = v[j].astype("i").T
    tag = ids[y, x]
    radius = d[y, x]
    good = (tag >= 0) & (radius > 5.6)
    close = mesh["distance"]
    near = (close > 5.6) & (np.floor(close) <= 8.0)
    ix = mesh["near"][near]
    keep = (np.floor(v[ix]) != v[ix]).any(1)
    index = np.r_[j[good], ix[keep]]
    length = np.r_[radius[good], close[near][keep]]
    owner = np.r_[tag[good], mesh["index"][near][keep]]
    valid = np.isfinite(mesh["height"][index])
    return index[valid].astype("i"), length[valid], owner[valid]


def exterior(tile, pts, d, z, usable):
    pos = home / "observations" / tile / "points.npz"
    with open(pos, "rb") as stream:
        if (
            hashlib.file_digest(stream, "sha256").hexdigest()
            != read(pos.parent / "verified.json")["sha256"]
        ):
            raise ValueError("changed survey")
    inp = np.load(pos)
    xy = origin(tile)
    top = inp["maxcm"]
    low = inp["mincm"]
    mask = inp["keep"]
    q = pts - xy
    u, v = np.floor(q + 750).astype("i").T
    use = d < 10.1
    for i in range(-1, 2):
        for j in range(-1, 2):
            use &= mask[v + i, u + j]
    if not (q[~use] == np.rint(q[~use])).all():
        raise ValueError("missing return support for near vertices")
    out = np.zeros((len(pts), 9), "f")
    out[:, :2] = pts
    out[:, 2:4] = z[:, None]
    if use.any():
        data = sample_surface(inp["points"], np.c_[q[use], np.full(use.sum(), 0.78)])
        data[:, [1, 7]] += 30
        temp = {
            "free": usable[use],
            "distance": d[use],
            "prior": z[use],
            "xy": pts[use],
            "planes": data,
        }
        out[use] = raw_input(temp)
    if (~use).any():
        a = surrounds(pts[~use], xy - 750, top * 0.01 + 30.0, low * 0.01 + 30.0)
        dz = a[:, 0] - z[~use]
        w = a[:, 3] * ease((8.5 - np.maximum(dz, -2.5 * dz)) / 2.0)
        sel = np.flatnonzero(~use)
        out[sel, 3] = np.where(w > 0.0, a[:, 0], z[sel])
        out[sel, 4:6] = a[:, 1:3] * (w > 0.0)[:, None]
        out[sel, 6] = w
        out[sel, 7] = (abs(dz) < 0.19) & (w > 0.0)
        out[sel, 8] = usable[sel] * ease((19.0 - d[sel]) / 2.0)
    return out, use


def extend(name, src):
    g = loadgraph(src)
    meta = g["meta"]
    f = recipe(meta["model"])
    assert fitting_tiles() == meta["regions"]
    out = foldergraph / name
    out.mkdir(exist_ok=True)
    if (out / "meta.json").exists():
        raise FileExistsError(out)
    crop = obstacles()
    lookup = {}
    offset = 0
    for k, n in meta["cells"]:
        lookup[k] = g["inverse"][offset : offset + n]
        offset += n
    assert offset == len(g["inverse"])
    plan = np.load(home / "graphs/plan.npz")
    lines = np.c_[plan["raw"], np.arange(len(plan["raw"]))]
    shape = lines[:, :4].reshape(-1, 2, 2)
    l = shape.min(1)
    h = shape.max(1)
    n0 = len(g["xy"])
    count = n0
    cells = []
    links = []
    alld = []
    packed = []
    dense = []
    start = time.time()
    for t in fitting_tiles():
        begin = time.time()
        xy = []
        val = []
        dist = []
        free = []
        for k, lo, hi in blocks(t):
            near = ((l <= hi + 22.0) & (h >= lo - 22.0)).all(1)
            if not near.any():
                continue
            a = unpack_mesh(k)
            i, d, o = extensions(a, lo, lines[near])
            if not len(i):
                continue
            j = np.full(len(a["xy"]), -1, "i")
            if k in lookup:
                iy = a["near"][a["distance"] <= 5.6]
                iy = iy[np.isfinite(a["height"][iy])]
                j[iy] = lookup[k]
            if not (j[i] < 0).all():
                raise ValueError("overlapping regions")
            j[i] = np.arange(count, count + len(i))
            tri = j[a["tri"]]
            u = tri.ravel()
            v = tri[:, [1, 2, 0]].ravel()
            keep = (u >= 0) & (u < v) & (v >= n0)
            links.append(np.column_stack([u[keep], v[keep]]))
            pos = a["xy"][i]
            z = a["height"][i]
            cells.append([k, len(i)])
            writez(out / (k + ".zst"), i=i, d=d.astype("f"))
            count += len(i)
            xy.append(pos)
            dist.append(d)
            free.append(f["active"][o])
            val.append(z)
        if not val:
            continue
        p = np.concatenate(xy)
        ds = np.concatenate(dist)
        z = np.concatenate(val)
        allow = np.concatenate(free)
        allow[crop.query(sh.points(p), predicate="intersects")[0]] = False
        data, use = exterior(t, p, ds, z, allow)
        packed.append(data)
        alld.append(ds)
        dense.append(use)
        print(
            t,
            "new observations",
            len(data),
            "from plane",
            int(use.sum()),
            "s",
            round(time.time() - begin, 2),
            flush=True,
        )
    pts = np.concatenate(packed)
    dist = np.concatenate(alld)
    dense = np.concatenate(dense)
    ids = gridkey(pts[:, :2])
    u, i, inv = np.unique(ids, return_index=True, return_inverse=True)
    inv = inv.ravel().astype("i")
    if len(np.intersect1d(u, gridkey(g["xy"]))) > 0:
        raise ValueError("old and new lattice junctions overlap")
    if np.max(abs(pts[i[inv], 2] - pts[:, 2])) > 1e-5:
        raise ValueError("elevation mismatch along square boundary")
    ids0 = np.r_[np.arange(n0, dtype="i"), inv + n0]
    links = np.sort(ids0[np.concatenate(links)], 1)
    links = links[np.lexsort((links[:, 1], links[:, 0]))]
    if np.max(links) >= len(i) + n0:
        raise RuntimeError("index bounds")
    np.save(out / "points.npy", pts[i])
    np.save(out / "distance.npy", dist[i])
    np.save(out / "inverse.npy", inv)
    np.save(out / "pair.npy", links)
    np.save(out / "dense.npy", dense[i])
    record = {
        "core": src,
        "model": meta["model"],
        "hash": meta["hash"],
        "regions": meta["regions"],
        "coreCount": n0,
        "count": len(u),
        "cells": cells,
    }
    save(out / "meta.json", record)
    print(
        name,
        "nodes",
        len(i),
        "edges",
        len(links),
        "seconds",
        round(time.time() - start, 1),
        flush=True,
    )


def loadmore(name):
    root0 = foldergraph / name
    m = read(root0 / "meta.json")
    return dict(
        meta=m,
        **{
            k: np.load(root0 / (k + ".npy"), mmap_mode="r")
            for k in ("inverse", "points", "distance", "dense", "pair")
        },
    )


if __name__ == "__main__":
    extend(*sys.argv[1:])
