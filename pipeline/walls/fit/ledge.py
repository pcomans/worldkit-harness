"""Infer elevated wall bearings from same-side first hits. Every bearing belongs to a mapped wall."""

import os

import numpy as np
import shapely as sh
from blocks import blocks
from estimator import link_fit, med, side_neighbors
from field import fitting_tiles, home, order, origin, read, save
from scene import local_context, source_scene
from solids import box, miter
from surface import height
from swaths import basis
from touch import sample_columns
from treatment import recipe


def observe_side(raw, edge, cap, sign):
    seq = slice(45, None) if sign > 0 else slice(45, None, -1)
    n = raw[:, seq, 0]
    s = raw[:, seq, 4].astype("f") * 0.01 + 30
    spread = (raw[:, seq, 5] - raw[:, seq, 3]) * 0.01
    v = 0.1 * np.arange(46)[None, :] - edge[:, None]
    supported = (
        (n >= 3)
        & (spread < 0.36)
        & (s < cap[:, None] - 0.075)
        & (s > cap[:, None] - 8.5)
        & (v > 0.055)
    )
    first = supported & (v < 0.72)
    h = med(np.where(first, s, np.nan))
    b = np.zeros(len(h))
    # Estimate a robust surface at the outside of the wall, not a high global percentile.
    for j in range(4):
        err = s - (h[:, None] + v * b[:, None])
        use = (v < 1.35) & supported & (abs(err) < (0.34 if j == 0 else 0.20))
        w = np.where(use, 1.0 / (1.0 + (err / 0.082) ** 2), 0.0)
        S = np.maximum(0.01, w.sum(1))
        mx = (v * w).sum(1) / S
        my = (s * w).sum(1) / S
        xx = np.sum(w * (v - mx[:, None]) ** 2, 1)
        b = np.clip(
            np.sum(w * (v - mx[:, None]) * (s - my[:, None]), 1) / (xx + 0.008 * S),
            -0.35,
            0.35,
        )
        h = np.where(S > 1.0, my - mx * b, np.nan)
    diff = abs(s - (h[:, None] + v * b[:, None]))
    ok = supported & (diff < 0.15 + 0.036 * v)
    holes = (~ok) & (v >= 0.12)
    # Stop at the first pair of unsupported bins. Never bridge an occluded aisle.
    blocked = np.maximum.accumulate(holes[:, 1:] & holes[:, :-1], axis=1)
    band = ok & ~np.c_[np.zeros(len(n), bool), blocked]
    width = np.max(np.where(band, v, 0.0), 1) + 0.044
    low = band & (v < 0.82)
    valid = (low.sum(1) >= 4) & (width >= 0.41) & (h <= cap - 0.06)
    return {
        "h": h,
        "slope": b,
        "width": width,
        "valid": valid,
        "count": low.sum(1),
        "error": med(np.where(low, diff, np.nan)),
    }


def observations(plan, f):
    x, _u, normal = basis(plan["raw"])
    c = f["xy"].mean(1)
    shift = np.sum(normal * (c - x), 1)
    wanted = f["active"] & f["elevated"]
    covered = np.zeros(len(wanted), bool)
    result = {}
    for tile in fitting_tiles():
        src = home / "graphs" / ("raw-" + tile + ".npz")
        if not src.exists():
            continue
        a = np.load(src)
        idx = a["i"]
        use = wanted[idx]
        covered[idx] = True
        i = idx[use]
        if not len(i):
            continue
        data = a["profiles"][use]
        for j, d in enumerate([-1, 1]):
            v = observe_side(
                data, d * shift[i] + f["width"][i] * 0.5, f["topmid"][i], d
            )
            for k, y in v.items():
                if k not in result:
                    result[k] = np.zeros((len(f["xy"]), 2), y.dtype)
                result[k][i, j] = y
    if np.any(wanted & ~covered):
        raise ValueError("Missing profiles for active wall stations")
    if not wanted.any():
        # Ground-only jobs have no raised bearings to estimate. No valid
        # support can be inferred from one of these empty rows.
        result = {
            k: np.zeros((len(wanted), 2)) for k in ("h", "slope", "width", "error")
        }
        result["valid"] = np.zeros((len(wanted), 2), bool)
        result["count"] = np.zeros((len(wanted), 2), np.int64)
    return result


def material_support(p, h, variant=None):
    # Estimate nearby bearing from reconstruction alone, separately for each side.
    ground = height(p)
    objects = source_scene(variant=variant)[0]
    tree = sh.STRtree(sh.points(p))
    roof = np.full(len(h), np.nan)
    visited = np.zeros(len(h), bool)
    for tile in order:
        c = origin(tile)
        area = local_context(objects, c - 600, c + 600)
        for key, lo, hi in blocks(tile):
            idx = tree.query(sh.box(*lo, *hi))
            xy = p[idx]
            v = idx[((xy >= lo) & (xy < hi)).all(1)]
            if not len(v):
                continue
            assert not visited[v].any()
            visited[v] = True
            roof[v] = sample_columns([], local_context(area, lo, hi), p[v], h[v])[:, 1]
    if not visited.all():
        raise ValueError("support beyond observed map")
    return ground, roof


def intersecting_roads(p):
    raw = read(home / "graphs/context.json")
    shapes = []
    for key, line, kind, width, deck, tunnel, layer in raw["ways"]:
        if deck or tunnel or kind != "vehicle":
            continue
        shapes.append(sh.LineString(line).buffer(width * 0.50, cap_style="flat"))
    tree = sh.STRtree(shapes)
    i, _ = tree.query(sh.points(p), predicate="intersects")
    yes = np.zeros(len(p), bool)
    yes[i] = True
    return yes


def candidates(p, s, f, observed):
    point, _u, n = basis(f["xy"].reshape(-1, 4))
    # A bridge carries its own thin edge. A second support down to earth
    # would fill the same opening even if the wall itself is correctly seated.
    free = observed["valid"] & ~(f["deckAnchor"] | f["deckUnknown"])[:, None]
    f0 = np.flatnonzero(free.ravel())
    ix = f0 // 2
    side = f0 % 2
    outward = n[ix] * (side * 2.0 - 1.0)[:, None]
    hw = f["width"][ix] * 0.5
    center = point[ix] + outward * (hw + 0.085)[:, None]
    h = observed["h"].ravel()[f0]
    w = observed["width"].ravel()[f0]
    from hostmesh import variant

    foot, roof = material_support(center, h, variant(f["_model"]))
    base = np.fmax(foot, roof)
    # Check protected road and bridge crossings along each proposed support.
    along = np.minimum(w[:, None], np.arange(0.25, 4.5, 0.50))
    locations = (
        point[ix, None] + outward[:, None, :] * (hw[:, None] + along)[:, :, None]
    )
    road = intersecting_roads(locations.reshape(-1, 2)).reshape(along.shape).any(1)
    return {
        "ids": f0,
        "terrain": foot,
        "base": base,
        "road": road,
        "mapSpan": s["span"][ix, 12:25].any(1),
    }


def build(p, f, obs, material, *, extent, require, embed=0.16):
    # Make interface estimates consistent along visible stretches. Wedges connect across reversed ways too.
    ids = material["ids"]
    n = obs["valid"].size
    vals = obs["h"].ravel()
    u, v = side_neighbors(p["pairs"])
    jmp = abs(vals[u] - vals[v])
    same = obs["valid"].ravel()[u] & obs["valid"].ravel()[v] & (jmp < 0.27)
    count = np.bincount(np.r_[u[same], v[same]], minlength=n)
    valid = (count[ids] >= require) & np.isfinite(material["terrain"])
    valid &= (vals[ids] > material["terrain"] + 0.5) & (
        vals[ids] > material["base"] + 0.10
    )
    sel = ids[valid]
    i = sel // 2
    side = sel % 2
    if not len(i):
        print("No support strips meet the evidence criteria", flush=True)
        return {
            "plan": np.empty((0, 2, 2, 2)),
            "top": np.empty((0, 2)),
            "bottom": np.empty((0, 2)),
            "way": p["way"][i],
            "station": i,
            "side": side,
            "active": np.empty(0, bool),
            "width": np.empty(0),
            "plateOnly": np.empty(0, bool),
            "tangentRepair": np.empty(0, bool),
        }
    w = np.minimum(obs["width"].ravel()[sel], extent)
    z = link_fit(
        np.nan_to_num(vals), np.ones(n), u, v, np.where(same, 0.42, 0), 0.09, passes=5
    )
    outer = obs["slope"].ravel()[sel]
    contact = z[sel] + np.clip(0.27 * w, 0.08, 0.40) * outer
    # Use each observed side's joined miter as a shared inner edge.
    c = f["xy"][i]
    a = c[:, 1] - c[:, 0]
    L = np.linalg.norm(a, axis=1)
    a /= L[:, None]
    normal = np.c_[a[:, 1], -a[:, 0]] * (side * 2.0 - 1.0)[:, None]
    hw = f["width"][i] * 0.5
    edge = c + normal[:, None, :] * (hw + w)[:, None, None]
    mitered = miter(f, p)[i]
    inside = mitered[np.arange(len(i)), :, side]
    inner = 0.72 * inside + 0.28 * c
    # Connect the outer grade edge at bends whose miters lie in both adjacent sections.
    where = np.full(n, -1, "i")
    where[sel] = np.arange(len(sel))
    keep = same & (where[u] >= 0) & (where[v] >= 0)
    t = where[u[keep]]
    j = where[v[keep]]
    ea = p["pairs"][keep, 0] % 2
    eb = p["pairs"][keep, 1] % 2
    va = edge[t, ea]
    vb = edge[j, eb]
    q = (va + vb) * 0.5
    ok = (np.abs(((q - va) * a[t]).sum(1)) < 0.40 * L[t]) & (
        np.abs(((q - vb) * a[j]).sum(1)) < 0.40 * L[j]
    )
    ok &= np.abs(w[t] - w[j]) < 0.60
    edge[t[ok], ea[ok]] = q[ok]
    edge[j[ok], eb[ok]] = q[ok]
    roof = np.repeat(contact[:, None], 2, axis=1)
    common = (contact[t] + contact[j]) * 0.5
    roof[t, ea] = common
    roof[j, eb] = common
    upper = f["top"][i]
    roof = np.minimum(roof, upper - 0.035)
    plate = roof - 0.24
    anchor = material["base"][valid]
    base = np.minimum(anchor[:, None] - embed, plate)
    protected = material["mapSpan"][valid] | material["road"][valid]
    lower = np.where(protected[:, None], plate, base)
    q = np.empty((len(i), 2, 2, 2))
    r = np.arange(len(i))
    q[r, :, side] = edge
    q[r, :, 1 - side] = inner

    # Very short taps at concave corners can fold. Repair locally by following the original tangents.
    def check(q):
        ring = q[:, [0, 1, 1, 0], [1, 1, 0, 0]]
        d = np.roll(ring, -1, 1) - ring
        e = np.roll(d, -1, 1)
        return (d[:, :, 0] * e[:, :, 1] - d[:, :, 1] * e[:, :, 0] <= 1.0e-7).any(1)

    bad = check(q)
    if bad.any():
        k = r[bad]
        q[k, :, side[bad]] = (
            c[bad] + normal[bad, None, :] * (hw[bad] + w[bad])[:, None, None]
        )
        q[k, :, 1 - side[bad]] = (
            c[bad] + normal[bad, None, :] * (hw[bad] - 0.04)[:, None, None]
        )
    if check(q).any():
        raise ValueError("support face folds")
    triangles = box(q, roof, lower)
    if not np.isfinite(triangles).all():
        raise ValueError("unknown height in host geometry")
    d = np.linalg.norm(q - p["raw"][i].reshape(-1, 2, 1, 2), axis=3)
    if not d.max() < 6.0:
        raise ValueError("outside support envelope")
    return {
        "plan": q,
        "top": roof,
        "bottom": lower,
        "way": p["way"][i],
        "active": np.ones(len(i), bool),
        "station": i,
        "side": side,
        "width": w,
        "plateOnly": (np.max(roof - lower, axis=1) < 0.241),
        "tangentRepair": bad,
    }


def support_stats(plan, patch):
    """Count active emitted supports, including newly added bearings."""
    valid = patch["active"]
    lengths = plan["length"][patch["station"][valid]]
    return {
        "count": len(lengths),
        "surfaceLength": float(lengths.sum()),
        "area": float(lengths @ patch["width"][valid]),
        "plateOnly": int(patch["plateOnly"][valid].sum()),
        "tangentRepairs": int(patch["tangentRepair"][valid].sum()),
        "inferredHeights": int(patch["inferred"][valid].sum()),
        "widened": int(patch["widened"][valid].sum()),
    }


def materialize(label, name, params):
    from continuity import extend

    f = recipe(label)
    p = dict(np.load(home / "graphs/plan.npz"))
    s = dict(np.load(home / "graphs/survey.npz"))
    row = extend(p, f, observations(p, f), **params["continuous"])
    material = candidates(p, s, f, row)
    folder = home / "geometry/supports"
    folder.mkdir(exist_ok=True)
    patch = build(
        p, f, row, material, extent=params["extent"], require=params["require"]
    )
    for key in ["inferred", "widened"]:
        patch[key] = row[key][patch["station"], patch["side"]]
    path = folder / (name + ".npz")
    if path.exists():
        raise FileExistsError(path)
    for d in ("geometry", "model"):
        source = home / d / (label + ".npz")
        out = home / d / (name + ".npz")
        os.link(source, out)
    np.savez_compressed(path, **patch)
    record = read(home / "model" / (label + ".json"))
    data = {"parent": label, "policy": params, **support_stats(p, patch)}
    record.update(name=name, supports=data)
    save(home / "model" / (name + ".json"), record)
    print(name, data, flush=True)
