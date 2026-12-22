"""Fixed context in both arms. Read the supplied atlas and the synthetic survey only."""

import sys
import time
from collections import defaultdict

import numpy as np
import shapely as sh
from estimator import med
from field import home, order, origin, read, save, tiles
from scipy.ndimage import median_filter
from solids import box, extrude, miter
from surface import height, writez

folder = home / "geometry/objects"


def samples(z, lo, q):
    ix = np.floor(q - lo).astype("i")
    ok = ((ix >= 0) & (ix < z.shape[::-1])).all(-1)
    r = np.full(ok.shape, np.nan)
    r[ok] = z[ix[..., 1][ok], ix[..., 0][ok]]
    return r


def roof(poly, z, lo):
    x0, y0, x1, y1 = poly.bounds
    a = np.maximum(0, np.floor(np.array([x0, y0]) - lo).astype("i"))
    b = np.minimum(z.shape[::-1], np.ceil(np.array([x1, y1]) - lo).astype("i"))
    if (b <= a).any():
        return None, 0
    x = np.arange(a[0], b[0]) + lo[0] + 0.5
    y = np.arange(a[1], b[1]) + lo[1] + 0.5
    sh.prepare(poly)
    inside = sh.contains_xy(poly, x[None], y[:, None])
    heights = z[a[1] : b[1], a[0] : b[0]][inside]
    h = heights[np.isfinite(heights)]
    return (float(np.median(h)), len(h)) if len(h) else (None, 0)


def deck_sections(line, width, z, lo, terrain):
    # Use the top surface at the mapped road, without vertical knowledge of the structure.
    a = np.asarray(line)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(a, axis=0), axis=1))]
    if s[-1] < 1e-6:
        raise ValueError("no deck length")
    stations = np.unique(np.r_[s, np.linspace(0.0, s[-1], 1 + int(np.ceil(s[-1] / 2)))])
    stations = stations[np.r_[True, np.diff(stations) > 0.02]]
    if len(stations) < 2:
        raise ValueError("collapsed deck")
    xy = np.c_[np.interp(stations, s, a[:, 0]), np.interp(stations, s, a[:, 1])]
    t = np.gradient(xy, axis=0)
    t /= np.maximum(1e-8, np.linalg.norm(t, axis=1))[:, None]
    r = np.c_[t[:, 1], -t[:, 0]]
    query = (
        xy[:, None, :]
        + r[:, None, :]
        * np.linspace(-0.37 * width, 0.37 * width, max(3, int(width * 1.6)))[
            None, :, None
        ]
    )
    points = samples(z, lo, query)
    heights = med(points)
    ground = np.interp(stations, s, terrain)
    ok = np.isfinite(heights) & (heights >= ground - 0.12)
    if ok.any():
        h = np.interp(stations, stations[ok], heights[ok])
        h = median_filter(h, size=5, mode="nearest")
        # Suppress isolated or very abrupt overhead hits using distance along the same mapped road.
        for j in range(1, len(h)):
            h[j] = min(h[j], h[j - 1] + 0.28 * (stations[j] - stations[j - 1]) + 0.015)
        for j in range(len(h) - 2, -1, -1):
            h[j] = min(h[j], h[j + 1] + 0.28 * (stations[j + 1] - stations[j]) + 0.015)
        h = np.maximum(h, ground)
        mode = "measured" if ok.all() else "partial"
    else:
        h = ground + 4.5
        mode = "prior"
    b = np.stack([h[:-1], h[1:]], 1)
    p = np.stack([xy[:-1], xy[1:]], 1)
    m = {"xy": p, "width": np.full(len(p), width)}
    # Constant-width segments, rounded corners are outside this experiment.
    return box(miter(m), b, b - 0.40).reshape(-1, 3, 3), mode


def parts():
    d = read(home / "graphs/context.json")
    items = []
    for k, parts in d["buildings"]:
        for g in parts:
            p = sh.Polygon(g[0], g[1:])
            assert p.is_valid and p.area > 0
            items.append((k, "building", p, 0.0))
    for k, px, cl, w, bridge, tunnel, layer in d["ways"]:
        if bridge and not tunnel:
            items.append((k, "deck", sh.LineString(px), w))
    for k, parts, area in d["piers"]:
        assert area
        for idx, g in enumerate(parts):
            p = sh.Polygon(g[0], g[1:])
            if p.is_valid and p.area > 0:
                items.append((k + "#" + str(idx), "pier", p, 0.0))
            else:
                raise ValueError(("pier", k, idx))
    return items


def assigned():
    fs = parts()
    xy = np.array([tiles[k] for k in order])
    squares = sh.box(*(xy - 600).T, *(xy + 600).T)
    tree = sh.STRtree(squares)
    rows = defaultdict(list)
    outside = []
    for k, kind, g, w in fs:
        hits = tree.query(g, predicate="intersects")
        if not len(hits):
            outside.append(k)
            continue
        center = np.array(g.centroid.coords[0])
        ix = hits[np.argmin(np.sum((xy[hits] - center) ** 2, axis=1))]
        owner = order[ix]
        rows[owner].append((k, kind, g, w, list(map(int, sorted(hits)))))
    return rows, outside


def dsm(tile):
    meta = home / "observations" / tile / "verified.json"
    if not meta.exists():
        raise ValueError("survey not available " + tile)
    pos = meta.parent / "points.npz"
    top = np.load(pos)["maxcm"].astype(float)
    top[top == -1000000] = np.nan
    return top * 0.01 + 30.0, origin(tile) - 750


def region(tile, items):
    tfile = folder / (tile + ".zst")
    stats = folder / (tile + ".json")
    if stats.exists() and tfile.exists():
        return
    z, lo = dsm(tile)
    rows = []
    mesh = []
    counts = defaultdict(int)
    for key, kind, g, width, touches in items:
        p = np.array((g.exterior if kind != "deck" else g).coords)
        # Fixed top and bottom from observation surface, never changed based on the wall proposal.
        ground = height(p)
        valid = np.isfinite(ground)
        tri = np.empty((0, 3, 3))
        mode = "missing ground"
        if valid.any():
            ground[~valid] = np.median(ground[valid])
            if kind == "deck":
                tri, mode = deck_sections(p, width, z, lo, ground)
            else:
                roofz, n = roof(g, z, lo)
                base = float(np.min(ground) - 0.22)
                if kind == "pier":
                    if n >= 4:
                        top = roofz
                        mode = "measured"
                    else:
                        top = float(np.median(ground) + 0.30)
                        mode = "prior"
                    base = top - 0.40
                elif n and roofz >= np.median(ground) + 1.2:
                    top = roofz
                    mode = "measured"
                else:
                    top = float(np.median(ground) + 6.0)
                    mode = "prior"
                tri = extrude(g, base, top)
        if not np.isfinite(tri).all():
            raise AssertionError((key, "nonfinite"))
        counts[kind + " " + mode] += 1
        rows.append(
            {
                "key": key,
                "kind": kind,
                "source": mode,
                "touches": touches,
                "n": len(tri),
                "valid": int(valid.sum()),
                "total": len(valid),
            }
        )
        mesh.append(tri)
    t = np.concatenate(mesh) if mesh else np.empty((0, 3, 3), "d")
    assert t.size == 0 or (t[:, :, 2].min() > -500 and t[:, :, 2].max() < 2500)
    writez(tfile, tri=t)
    save(stats, rows)
    print(time.strftime("%H:%M:%S"), tile, len(rows), dict(counts), flush=True)


if __name__ == "__main__":
    regionmap, out = assigned()
    save(
        folder / "index.json",
        {
            "items": {
                tile: [(k, kind, touch) for k, kind, g, width, touch in items]
                for tile, items in regionmap.items()
            },
            "outside": out,
        },
    )
    print(
        "features",
        sum(map(len, regionmap.values())),
        "outside survey",
        len(out),
        "tiles",
        len(regionmap),
        flush=True,
    )
    for tile in sys.argv[1:] or order:
        if (home / "observations" / tile / "verified.json").exists():
            region(tile, regionmap[tile])
