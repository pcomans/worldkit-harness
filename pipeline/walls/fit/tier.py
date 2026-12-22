"""Partition mapped buildings at wall alignments supported by height observations.
No source geometry, object classes or survey references are available here.
"""

import itertools
import json
import sys
from collections import Counter

import numpy as np
import shapely as sh
from context_scene import assigned, dsm
from context_scene import folder as objects
from field import fitting_tiles, home, maplines, read
from hostmesh import assemble, register
from mapsupport import targets
from surface import readz
from swaths import basis


def splits(poly, lines, minline=1.05):
    seen = set()
    center = np.array(poly.centroid.coords[0])
    result = []
    # Use only existing wall orientations and positions. No cuts from a reference outline.
    for line in lines:
        p = np.array(line, "d")
        for a, b in itertools.pairwise(p):
            t = b - a
            length = np.linalg.norm(t)
            if length < minline or not sh.dwithin(sh.LineString([a, b]), poly, 0.7):
                continue
            t /= length
            if t[0] < -1.0e-5 or abs(t[0]) <= 1.0e-5 and t[1] < 0.0:
                t = -t
                a, b = b, a
            n = np.array([t[1], -t[0]])
            d = (a - center) @ n
            q = (
                int(np.rint(np.arctan2(t[1], t[0]) * 45.0)),
                int(np.rint(d * 4)),
                int(np.rint(a @ t * 5)),
                int(np.rint(b @ t * 5)),
            )
            if q in seen:
                continue
            seen.add(q)
            result.append((a, n, t, length))
    return result


def frame(edges, mindist=1.35):
    # Extend the two ends of a mapped wall perpendicularly to the wall.
    # Preserve separated collinear runs for end cuts but avoid repeated parallel planes.
    cuts = []
    keys = set()
    for a, n, t, length in edges:
        key = tuple(np.rint(np.r_[n * 200.0, a @ n * 5.0]).astype(int))
        if key in keys:
            continue
        keys.add(key)
        cuts.append((a, n, t, length))
    for a, n, t, length in edges:
        if length < mindist:
            continue
        for x in (a, a + t * length):
            key = tuple(np.rint(np.r_[t * 200.0, x @ t * 5.0]).astype(int))
            if key in keys:
                continue
            keys.add(key)
            cuts.append((x, t, -n, length))
    return cuts


def cut(geom, a, n, t):
    # Large local half-plane, with an explicit check that the source polygon fits.
    l, b, r, h = geom.bounds
    size = 3 * (np.hypot(l - r, b - h) + np.linalg.norm(a - [l, b]) + 1.0)
    p = a - t * size
    q = a + t * size
    return tuple(
        sh.intersection(geom, sh.Polygon([p, q, q + n * v, p + n * v]))
        for v in [-size, size]
    )


def region_level(vals, quantile=0.5):
    return (
        float(np.median(vals))
        if quantile == 0.5
        else float(np.quantile(vals, quantile))
    )


def segment(
    polygon,
    xy,
    z,
    edges,
    *,
    min_area=9.0,
    min_step=0.75,
    score=0.12,
    penalty=5.0,
    depth=4,
    local=False,
    quantile=0.5,
    limit=9.0,
    criterion="median",
):
    def go(geom, s, h, cuts, lvl):
        z0 = region_level(h, quantile)

        def done():
            return [(geom, z0)]

        if lvl >= depth or len(s) < 2 * min_area or len(cuts) == 0:
            return done()
        loss0 = np.minimum(abs(h - z0), limit).sum()
        ranks = []
        if criterion in ("mixed", "moment"):
            v0 = np.clip(h - z0, -limit, limit)
            dispersion = np.var(v0) * len(h)
        for j, (a, n, t, length) in enumerate(cuts):
            d = (s - a) @ n
            low = d < 0
            L = int(low.sum())
            R = len(s) - L
            if min(L, R) < min_area:
                continue
            za = region_level(h[low], quantile)
            zb = region_level(h[~low], quantile)
            if abs(zb - za) < min_step and criterion == "median":
                continue
            if local:
                # Demand evidence close to the mapped segment, not merely a difference between remote regions.
                u = (s - a) @ t
                near = (abs(d) < 4.0) & (abs(u) < length + 2.0)
                if min((near & low).sum(), (near & ~low).sum()) < 3:
                    continue
                c = np.median(h[near & low])
                v = np.median(h[near & ~low])
                if (v - c) * np.sign(zb - za) < min_step * 0.55:
                    continue
            proposed = np.where(low, za, zb)
            loss1 = np.minimum(abs(h - proposed), limit).sum()
            gain = loss0 - loss1
            if criterion == "median":
                if gain <= penalty + loss0 * score:
                    continue
                ranks.append((gain, j, low))
            elif criterion in ("mixed", "moment"):
                gap = abs(np.mean(v0[low]) - np.mean(v0[~low]))
                second = gap * gap * L * R / len(s)
                score1 = (
                    (gain - penalty) / (loss0 + 0.01)
                    if abs(zb - za) >= min_step and criterion == "mixed"
                    else 0.0
                )
                score2 = (
                    (second - penalty) / (dispersion + 0.01)
                    if gap >= min_step * 0.32
                    else 0.0
                )
                rank = max(score1, score2)
                if rank > score:
                    ranks.append((rank, j, low))
            else:
                raise ValueError(criterion)
        if not ranks:
            return done()
        for gain, j, low in sorted(ranks, key=lambda x: (-x[0], x[1])):
            left, right = cut(geom, *cuts[j][:3])
            if (
                min(left.area, right.area) < min_area
                or abs(left.area + right.area - geom.area) > 0.0001
            ):
                continue
            keep = cuts[:j] + cuts[j + 1 :]
            return go(left, s[low], h[low], keep, lvl + 1) + go(
                right, s[~low], h[~low], keep, lvl + 1
            )
        return done()

    return go(polygon, xy, z, edges, 0)


def evidence(shape, mesh, z, lo, rim=0.68):
    b = shape.buffer(-rim) if rim else shape
    if b.is_empty:
        return None
    l, y, r, h = b.bounds
    x0, y0 = np.maximum(0, np.floor(np.array([l, y]) - lo).astype("i"))
    x1, y1 = np.minimum(z.shape[::-1], np.ceil(np.array([r, h]) - lo).astype("i"))
    if x0 >= x1 or y0 >= y1:
        return None
    x, y = np.meshgrid(lo[0] + np.arange(x0, x1) + 0.5, lo[1] + np.arange(y0, y1) + 0.5)
    heights = z[y0:y1, x0:x1]
    sh.prepare(b)
    ok = (
        sh.contains_xy(b, x, y)
        & np.isfinite(heights)
        & (heights > mesh[:, :, 2].min() + 1.0)
    )
    if ok.sum() < 8:
        return None
    return np.c_[x[ok], y[ok]], heights[ok]


def bearing_samples(reference):
    from ledge import observations

    p = dict(np.load(home / "graphs/plan.npz"))
    f = dict(np.load(home / "model" / (reference + ".npz")))
    obs = observations(p, f)
    c, _u, n = basis(f["xy"].reshape(-1, 4))
    i, j = np.nonzero(obs["valid"])
    xy = c[i] + n[i] * (2.0 * j - 1.0)[:, None] * (0.5 * f["width"][i] + 0.27)[:, None]
    return (
        sh.STRtree(sh.points(xy)),
        obs["h"][i, j],
        p["length"][i],
        p["way"][i],
        obs["width"][i, j],
    )


def supported(h, panels, ground, indices, minrun, tolerance, obs=None, back=None):
    tree, levels, length, owners, width = h
    updated = []
    for g, z in panels:
        if z > ground:
            ids = tree.query(g, predicate="intersects")
            good = (abs(levels[ids] - z) < tolerance) & np.isin(owners[ids], indices)
            reach = np.sum(length[ids][good] * np.minimum(1.0, width[ids][good] / 1.5))
            if reach < minrun:
                from roofcuts import backed

                if back is None or not backed(g, z, *obs, **back):
                    z = ground
        updated.append((g, z))
    return updated


def close_panel(panels, pool, cut_mode="up"):
    from enclosure import replace

    if cut_mode not in ("up", "both"):
        raise ValueError(cut_mode)
    return replace(panels, pool, raiseonly=cut_mode == "up")


def build(reference, variants):
    active, _ignored = targets(reference)
    h = (
        bearing_samples(reference)
        if any(o.get("arm") == "anchor" or "plateaus" in o for o in variants.values())
        else None
    )
    ways = list(maplines()[0].values())
    contracts = assigned()[0]
    updates = {k: {} for k in variants}
    stats = {k: Counter() for k in variants}
    count = 0
    for t in fitting_tiles():
        shapes = contracts[t]
        if not any(k in active for k, *_ in shapes):
            continue
        z, lo = dsm(t)
        observed = {"peak": z}
        meta = read(objects / (t + ".json"))
        tri = readz(objects / (t + ".zst"))["tri"]
        start = 0
        for (key, kind, shape, w, touch), info in zip(shapes, meta):
            mesh = tri[start : start + info["n"]]
            start += len(mesh)
            if key not in active:
                continue
            origin = mesh[:, :, 2].min()
            current = mesh[:, :, 2].max()
            assert key == info["key"] and kind == "building"
            count += 1
            edges = splits(shape, [ways[i]["line"] for i in active[key][2]])
            for name, options in variants.items():
                o = dict(options)
                rim = o.pop("rim", 0.68)
                treatment = o.pop("arm", "split")
                data = o.pop("observation", "peak")
                direction = o.pop("cut_mode", "up")
                if data not in observed:
                    from upper_return import upper

                    observed[data] = upper(t, z, arm=data)
                q = evidence(shape, mesh, observed[data], lo, rim)
                stat = stats[name]
                if q is None:
                    stat["no survey"] += 1
                    continue
                axes = frame(edges) if o.pop("ends", False) else edges
                run, tol = o.pop("minrun", 1.5), o.pop("tolerance", 0.5)
                requests = o.pop("plateaus", None)
                cuts = o.pop("cuts", None)
                back = o.pop("back", None)
                if cuts is not None:
                    from roofcuts import propose

                    axes = propose(shape, q, axes, **cuts)
                panels = segment(shape, *q, axes, **o)
                if treatment == "anchor":
                    if len(panels) == 1:
                        if requests is None:
                            stat["no split"] += 1
                            continue
                        panels = [(shape, current)]
                    else:
                        panels = supported(
                            h, panels, current, active[key][2], run, tol, q, back
                        )
                elif treatment not in ("split", "lower", "raise", "cut"):
                    raise ValueError(("unknown host rule", treatment))
                if treatment == "split" and len(panels) == 1:
                    stat["no split"] += 1
                    continue
                if treatment == "lower":
                    panels = [(g, min(z0, current)) for g, z0 in panels]
                if treatment == "raise":
                    panels = [(g, max(z0, current)) for g, z0 in panels]
                if treatment == "cut":
                    if len(panels) == 1:
                        stat["no split"] += 1
                        continue
                    panels = [(g, min(z0, current)) for g, z0 in panels]
                if requests is not None:
                    from enclosure import candidates

                    ix = active[key][2]
                    pool = candidates(
                        h, ix, shape, [ways[v]["line"] for v in ix], q, **requests
                    )
                    if pool:
                        stat["enclosed"] += len(pool)
                        panels = close_panel(panels, pool, direction)
                if max(abs(z0 - current) for g, z0 in panels) < 0.05:
                    stat["below 5cm"] += 1
                    continue
                updated = assemble(shape, origin, panels)
                updates[name][key] = updated
                stat["parts"] += len(panels)
                stat["replaced"] += 1
                stat["total area"] += round(shape.area, 3)
                stat["up"] += round(
                    sum(g.area * max(0.0, z0 - current) for g, z0 in panels), 3
                )
                stat["down"] += round(
                    sum(g.area * max(0.0, current - z0) for g, z0 in panels), 3
                )
        assert start == len(tri)
    assert count == len(active)
    for k, o in variants.items():
        print(k, dict(stats[k]), flush=True)
        register(k, reference, updates[k], o, dict(stats[k]))


if __name__ == "__main__":
    build(sys.argv[1], json.loads(sys.argv[2]))
