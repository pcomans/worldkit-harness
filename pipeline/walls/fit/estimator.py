"""Survey-only wall estimator. File has no access to a reference or to a builder's flags."""

import hashlib
import json
import sys
import warnings

import numpy as np
from levels import by_support


def med(x, axis=-1):
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="All-NaN slice encountered")
        return np.nanmedian(x, axis)


def finite_or(x, y):
    return np.where(np.isfinite(x), x, y)


def side_neighbors(pairs):
    return pairs[:, 0], pairs[:, 1] ^ 1


def link_fit(obs, weight, src, dst, penalty, scale, passes=14):
    # Robust pairwise smoothing. The same estimate reaches both incident edges.
    y = obs.astype(float)
    out = y.copy()
    s = np.asarray(src)
    d = np.asarray(dst)
    if not len(s):
        return out
    n = len(y)
    assert y.shape == weight.shape and np.isfinite(y).all()
    for r in range(passes):
        link = penalty / np.sqrt(1 + ((out[s] - out[d]) / scale) ** 2)
        w = weight / np.maximum(1.0, abs(out - y) / (scale * 1.75))
        numer = (
            w * y + np.bincount(s, link * out[d], n) + np.bincount(d, link * out[s], n)
        )
        total = w + np.bincount(s, link, n) + np.bincount(d, link, n)
        out = np.divide(numer, total, out=out.copy(), where=total > 1e-9)
    return out


def anchors(dem, raw, obstacle, ret, source="mixed", gap=0.85):
    # Estimate a representative side grade from two exterior windows. The local sign follows each unmodified source way.
    dd = np.arange(-18, 19) * 0.25
    v = np.arange(-45, 46) * 0.1
    center = dem[:, 18].astype("d")
    if not np.isfinite(center).all():
        raise ValueError("missing DEM at wall")

    def channel(k):
        q = raw[:, :, k].astype("f")
        return np.where((raw[:, :, 0] > 0) & (q > -100000), q * 0.01 + 30, np.nan)

    counts = raw[:, :, 0]
    ground_counts = raw[:, :, 1]
    z20, z50, z80, fg = channel(3), channel(4), channel(5), channel(8)
    road = []
    slope = []
    support = []
    used = []
    obs = []
    quality = []
    for sign in [-1.0, 1.0]:
        # y is absolute simulation Z, slopes positive outward on both sides.
        clean = ~obstacle

        def dwin(lo, hi, sign=sign, clean=clean):
            ok = (dd * sign >= lo - 1.0e-7) & (dd * sign < hi - 1.0e-7)
            y = dem[:, ok]
            mask = clean[:, ok] & np.isfinite(y)
            return finite_or(
                med(np.where(mask, y, np.nan)), finite_or(med(y), center)
            ), np.mean(mask, axis=1)

        dn, v1 = dwin(gap, gap + 1.0)
        df, _v2 = dwin(gap + 1.0, gap + 2.0)
        ds = np.clip(df - dn, -0.42, 0.42)
        d0 = dn - ds * (gap + 0.35)

        def qwin(lo, hi, sign=sign, clean=clean):
            ok = (v * sign >= lo - 1.0e-7) & (v * sign < hi - 1.0e-7)
            ids = np.rint(v[ok] * 4 + 18).astype(int)
            allow = clean[:, ids]
            # Ignore mixed roof and vehicle bins. When the filter rejected every return, use the raw lower mode if near the survey.
            supported = (ground_counts[:, ok] >= 2) & np.isfinite(fg[:, ok])
            y = np.where(supported, fg[:, ok], z20[:, ok])
            if source == "raw":
                y = z20[:, ok]
            good = (
                (counts[:, ok] >= 2)
                & np.isfinite(y)
                & allow
                & (abs(y - dem[:, ids]) < 1.3)
            )
            if source == "ground":
                good &= supported
            valid = np.where(good, y, np.nan)
            return med(valid), good.mean(1), med(abs(valid - med(valid)[:, None]))

        rn, qn, err = qwin(gap, gap + 1.0)
        rf, _qf, _ = qwin(gap + 1.0, gap + 2.0)
        rs = np.clip(finite_or(rf, df) - finite_or(rn, dn), -0.42, 0.42)
        alpha = np.clip(qn * 1.4, 0, 1) * np.clip(
            (0.65 - finite_or(err, 0.8)) / 0.4, 0, 1
        )
        if source == "dem":
            alpha *= 0
        # Window center depends on the first retained bin.
        offs = (
            np.mean(v[(v * sign >= gap - 1e-7) & (v * sign < gap + 1.0 - 1e-7)]) * sign
        )
        s0 = alpha * rs + (1.0 - alpha) * ds
        raw0 = finite_or(rn, dn) - rs * (offs - 0.20)
        y0 = (1.0 - alpha) * d0 + alpha * raw0
        # Name unavailable side support. Preserve terrain prior underneath occluders.
        evidence = 0.64 * qn + 0.36 * v1
        if source == "dem":
            evidence = v1
        road.append(y0)
        slope.append(s0)
        support.append(evidence)
        used.append(alpha)
        obs.append(d0)
        quality.append(qn)
    side = np.stack(road, 1)
    slopes = np.stack(slope, 1)
    support = np.stack(support, 1)
    lo, hi = side.min(1), side.max(1)
    default = np.where(ret, 1.0, 2.0)
    # A map-only nominal slab is a declared inference where the top cannot be observed.
    prior = np.maximum(hi + 0.04, lo + default)
    credible = (z80 > lo[:, None] + 0.12) & (z80 < hi[:, None] + 4.0) & (counts >= 2)
    central = (abs(v) < 0.255)[None, :]
    seed = med(np.where(central & credible, z80, np.nan))
    candidate = (abs(z80 - seed[:, None]) < 0.22) & central & credible
    crest = med(np.where(candidate, z80, np.nan))
    count = candidate.sum(1)
    usable = (count >= 2) & np.isfinite(crest) & (crest > lo + 0.13)
    crest = finite_or(crest, prior)
    rough = finite_or(med(np.where(candidate, abs(z80 - crest[:, None]), np.nan)), 0.65)
    cap = (abs(z50 - crest[:, None]) < 0.16) & (counts >= 2)
    cap[:, abs(v) > 0.72] = False
    # Two-sided evidence outside an observed crown must drop before using it for thickness.
    l = np.min(np.where(cap, v, 1.0), 1)
    r = np.max(np.where(cap, v, -1.0), 1)
    width = np.where(
        usable & (l < 0.15) & (r > -0.15), np.clip(r - l + 0.1, 0.15, 1.5), np.nan
    )
    quality = np.clip(1.0 - rough / 0.27, 0.0, 1.0) * np.clip(count / 3.0, 0.0, 1.0)
    repeated = med(np.where((abs(v) < 0.16)[None, :] & (counts >= 2), z50, np.nan))
    reliability = np.where(usable, 0.40 + 0.60 * quality, 0.0)
    if source == "dem":
        reliability[:] = 0
        usable[:] = False
    return {
        "ground": side,
        "slope": slopes,
        "dem0": np.stack(obs, 1),
        "support": support,
        "rawUse": np.stack(used, 1),
        "prior": prior,
        "crest": crest,
        "usable": usable,
        "reliability": reliability,
        "central": finite_or(repeated, center),
        "width": width,
        "centralCount": counts[:, 42:49].sum(1),
        "center": center,
        "contact": obstacle[:, 18],
        "capL": l,
        "capR": r,
        "capCount": count,
        "rough": rough,
    }


def getfeatures(plan, survey, source="mixed", gap=0.85):
    from field import fitting_tiles, home

    cache = {}
    ready = np.zeros(len(plan["way"]), bool)
    for j, t in enumerate(fitting_tiles()):
        idx = np.flatnonzero(plan["tile"] == j)
        if not len(idx):
            continue
        path = home / "graphs" / ("raw-" + t + ".npz")
        if source == "dem":
            raw = np.zeros((len(idx), 91, 9), "i")
        elif path.is_file():
            q = np.load(path)
            assert np.array_equal(q["i"], idx)
            assert np.array_equal(q["dem"], survey["dem"][idx], equal_nan=True)
            raw = q["profiles"]
        else:
            continue
        a = anchors(
            survey["dem"][idx],
            raw,
            survey["building"][idx] | survey["span"][idx],
            survey["retaining"][idx],
            source,
            gap,
        )
        ready[idx] = True
        for k, v in a.items():
            if k not in cache:
                cache[k] = np.zeros((len(plan["way"]), *v.shape[1:]), v.dtype)
            cache[k][idx] = v
    if not cache:
        raise ValueError("No raw data yet")
    # Whole networks only. Quarantine every station in any network crossing into an unprocessed region.
    active = ~np.isin(plan["network"], np.unique(plan["network"][~ready]))
    cache["active"] = active
    cache["ready"] = ready
    return cache


def fit(
    plan,
    survey,
    a,
    *,
    mode="joint",
    strength=1.0,
    widthmode="default",
    stepped=False,
    ground_factor=1.0,
):
    plan = by_support(plan, a)
    e = plan["edge"]
    pairs = plan["pairs"]
    ang = plan["angle"]
    V = plan["xy"]
    u, v = side_neighbors(pairs)
    W = survey["retaining"]
    s0 = a["ground"].copy()
    support = a["support"]
    # Wedges are continuous even at T junctions. A reversed segment exchanges side labels.
    i, j = pairs.T // 2
    k = np.clip((np.pi - abs(np.pi - ang)) / np.pi, 0.1, 1.0)
    g = link_fit(
        s0.ravel(), 0.18 + support.ravel(), u, v, strength * (0.35 + 0.65 * k), 0.22
    ).reshape(-1, 2)
    grad = link_fit(
        a["slope"].ravel(),
        0.20 + support.ravel(),
        u,
        v,
        strength * (0.20 + 0.40 * k),
        0.10,
    ).reshape(-1, 2)
    g = np.where(a["ready"][:, None], g, 0.0)
    alpha = a["reliability"]
    ok = a["usable"]
    d = g.max(1) - g.min(1)
    prior = np.maximum(g.max(1) + 0.04, g.min(1) + np.where(W, 1.0, 2.0))
    if mode == "prior":
        alpha = alpha * 0
        ok = ok & False
    y = np.where(ok, a["crest"], prior)
    conf = 0.065 + alpha
    if mode == "prior":
        conf[:] = 0.6
    top = link_fit(y, conf, i, j, strength * 0.64, 0.18)
    top = np.maximum(top, g.min(1) + 0.10)

    # A continuous top joint at each meeting, unless the stepped profile variant is requested.
    def ends(flat, weight):
        wf = np.repeat(weight, 2)
        ev = e.ravel()
        zs = np.bincount(ev, wf * np.repeat(flat, 2), len(V)) / np.bincount(
            ev, wf, len(V)
        )
        return zs[e]

    joint = ends(top, 0.1 + alpha)
    if stepped:
        jump = abs(joint - top[:, None]) > 0.105
        joint = np.where(jump, top[:, None], joint)
    ground = np.repeat(g[:, None, :], 2, 1)
    x, y = side_neighbors(pairs)
    f = ground.reshape(-1, 2)
    val = (g.ravel()[x] + g.ravel()[y]) * 0.5
    f[pairs[:, 0], pairs[:, 0] % 2] = val
    f[pairs[:, 1], 1 - pairs[:, 1] % 2] = val
    base = ground.min(2) - 0.20
    joint = np.maximum(base + 0.22, joint)
    width = np.where(W, 0.40, 0.30)
    if widthmode == "measured":
        reliable = (
            np.isfinite(a["width"]) & (a["width"] < 0.9) & (a["width"] > 0.12) & ok
        )
        estimate = np.where(reliable, a["width"], width)
        width = link_fit(estimate, 0.13 + 0.7 * reliable, i, j, 0.95, 0.10)
    xy = V[e].copy()
    return {
        "xy": xy,
        "width": width,
        "top": joint,
        "bottom": base,
        "base": base.mean(1),
        "topmid": joint.mean(1),
        "foot": ground.mean(1),
        "ground": ground,
        "slope": grad,
        "confidence": alpha,
        "usable": ok,
        "step": d,
        "support": support,
        "contact": a["contact"],
        "raw": a["centralCount"],
        "active": a["active"],
        "ready": a["ready"],
    }


def prepare(label, source="mixed", gap=0.85, **kwargs):
    from field import home, save

    plan = dict(np.load(home / "graphs/plan.npz"))
    survey = dict(np.load(home / "graphs/survey.npz"))
    a = getfeatures(plan, survey, source, gap)
    f = fit(plan, survey, a, **kwargs)
    dst = home / "model" / (label + ".npz")
    if dst.exists():
        raise FileExistsError(dst)
    for k in ["xy", "width", "top", "bottom", "foot", "slope"]:
        assert np.isfinite(f[k][f["active"]]).all(), k
    np.savez(dst, **f)
    record = {
        "name": label,
        "source": source,
        "gap": gap,
        "method": kwargs,
        "reachable": int(f["active"].sum()),
        "ways": len(np.unique(plan["way"][f["active"]])),
        "networks": len(np.unique(plan["network"][f["active"]])),
        "measured": int((f["active"] & f["usable"]).sum()),
        "hash": hashlib.sha256(dst.read_bytes()).hexdigest(),
    }
    save(dst.with_suffix(".json"), record)
    print(record, flush=True)


if __name__ == "__main__":
    prepare(sys.argv[1], **json.loads(sys.argv[2]))
