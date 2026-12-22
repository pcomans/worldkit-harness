"""Disentangle the wall's supporting surface from the terrain under it. Inference only."""

import hashlib
import json
import sys

import numpy as np
from estimator import finite_or, fit, getfeatures, link_fit, med
from field import fitting_tiles, home, save
from swaths import basis


def supports(raw):
    v = np.arange(-45, 46) * 0.1
    n = raw[:, :, 0]

    def ch(i):
        return np.where(n >= 2, raw[:, :, i].astype("f") * 0.01 + 30.0, np.nan)

    low = ch(3)
    z = ch(4)
    upper = ch(5)
    mid = upper[:, 41:50]
    dist = abs(v[41:50])
    # Highest coherent patch across at least two nearby bins, with one inside 20 cm.
    reliable = (abs(np.diff(mid, axis=1)) < 0.19) & (
        np.minimum(dist[1:], dist[:-1]) <= 0.205
    )
    seed = np.max(np.where(reliable, (mid[:, 1:] + mid[:, :-1]) * 0.5, -np.inf), axis=1)
    same = abs(mid - seed[:, None]) < 0.18
    lid = med(np.where(same, mid, np.nan))
    # Use the surveyed shoulder of the higher platform that supports the rim. Do not lift earth beneath it.
    prox = (abs(v) < 1.76) & (abs(v) > 0.34)
    below = (z > lid[:, None] - 3.2) & (z <= lid[:, None] + 0.10) & prox
    planes = []
    counts = []
    for mask in [v < 0, v > 0]:
        use = mask & below
        val = med(np.where(use, z, np.nan))
        planes.append(val)
        counts.append((use & (abs(z - val[:, None]) < 0.18)).sum(1))
    p = np.stack(planes, 1)
    m = np.stack(counts, 1)
    good = (m >= 3) & (p < lid[:, None] - 0.12)
    rank = np.where(good, 0.25 * m + p - lid[:, None], -100.0)
    best = np.argmax(rank, axis=1)
    deck = np.where(good.any(1), p[np.arange(len(p)), best], np.nan)
    conf = np.where(good.any(1), np.max(np.where(good, m, 0), 1) / 13.0, 0.0)
    # Average the observed crest-support fraction from three quantiles. Count the compact connected cap only.
    cap = np.nan_to_num(
        sum(
            (abs(q - lid[:, None]) < 0.13).astype(float) * w
            for q, w in [(low, 0.29), (z, 0.42), (upper, 0.29)]
        )
    )
    cap[:, abs(v) > 0.81] = 0
    near = cap > 0.15
    gate = np.ones_like(near)
    gate[:, 46:] = np.minimum.accumulate(near[:, 46:], axis=1)
    gate[:, :45] = np.minimum.accumulate(near[:, :45][:, ::-1], axis=1)[:, ::-1]
    thick = 0.10 * (cap * gate).sum(1)
    center = np.sum((cap * gate) * v, axis=1) / np.maximum(0.10, thick * 10.0)
    # Strong same-height continuity outside the permitted width means the top is a plateau, not a measured thickness.
    reliablewidth = (
        (near[:, 44:47].sum(1) > 0)
        & (thick <= 0.76)
        & (thick >= 0.12)
        & ~(gate[:, [38, 52]].any(axis=1))
    )
    return {
        "lid": lid,
        "deck": deck,
        "deckconf": conf,
        "highcount": same.sum(1),
        "capw": thick,
        "capmid": center,
        "flanks": p,
        "reliablewidth": reliablewidth,
        "ridge": med(np.where(abs(v) < 0.23, upper, np.nan)),
        "maxgap": finite_or(med(np.where(prox, z, np.nan)), 0.0),
    }


def centres(plan, nudge=None):
    # Minimize normal displacements, using a weak penalty on along-wall extension.
    e = plan["edge"]
    n = len(plan["xy"])
    raw = plan["raw"]
    p = raw.reshape(-1, 2)
    t = np.repeat(basis(raw)[2], 2, axis=0)
    if nudge is not None:
        p = p + np.repeat(nudge, 2)[:, None] * t
    ux, uy = t.T

    def agg(x):
        return np.bincount(e.ravel(), x, minlength=n)

    xx = agg(ux * ux + 0.028)
    yy = agg(uy * uy + 0.028)
    xy = agg(ux * uy)
    vp = (p * t).sum(1)
    x = agg(vp * ux + p[:, 0] * 0.028)
    y = agg(vp * uy + p[:, 1] * 0.028)
    v = np.stack([x * yy - y * xy, y * xx - x * xy], 1) / (xx * yy - xy * xy)[:, None]
    off = v - plan["xy"]
    reach = np.linalg.norm(off, axis=1)
    v = plan["xy"] + off * np.minimum(1.0, 0.28 / np.maximum(reach, 1e-9))[:, None]
    # Do not invert a short return when extending through a skewed junction.
    for _ in range(6):
        tangent = raw[:, 2:] - raw[:, :2]
        length = np.linalg.norm(tangent, axis=1)
        projected = np.sum((v[e[:, 1]] - v[e[:, 0]]) * tangent, axis=1) / length
        bad = projected < np.minimum(0.06, 0.35 * length)
        if not bad.any():
            break
        at = e[bad].ravel()
        v[at] = plan["xy"][at]
    assert (np.linalg.norm(v[e[:, 1]] - v[e[:, 0]], axis=1) > 1e-5).all()
    return v


def features(plan, survey, source="mixed", gap=0.85):
    a = getfeatures(plan, survey, source, gap)
    for j, t in enumerate(fitting_tiles()):
        p = home / "graphs" / ("raw-" + t + ".npz")
        if not p.exists():
            continue
        doc = np.load(p)
        idx = doc["i"]
        from wall_profile import shoulder_samples

        raw = doc["profiles"]
        f = supports(raw)
        f.update(shoulder_samples(raw, doc.get("pulseProfile")))
        for k, v in f.items():
            if k not in a:
                a[k] = np.zeros((len(plan["edge"]), *v.shape[1:]), v.dtype)
            a[k][idx] = v
    return a


def model(
    plan,
    survey,
    a,
    *,
    adjust="joint",
    host="deck",
    width="default",
    limit=3.2,
    step=True,
    strength=1.0,
    source="mixed",
    resolve_levels=False,
):
    override = dict(a)
    hi = a["ground"].max(1)
    elevated = (a["highcount"] >= 2) & (a["lid"] > hi + limit) & a["ready"]
    inferred = np.where(survey["retaining"], 1.0, 1.4)
    platform = finite_or(a["deck"], a["lid"] - inferred)
    if host == "none":
        elevated[:] = False
    # An elevated rim is on a host, not a candidate step in the DEM.
    for key in ["ground", "slope", "support", "usable", "reliability", "crest"]:
        override[key] = a[key].copy()
    if resolve_levels:
        override["elevated"] = elevated
    override["ground"][elevated] = platform[elevated, None]
    override["slope"][elevated] = 0
    override["support"][elevated] = a["deckconf"][elevated, None]
    override["usable"][elevated] = True
    override["crest"][elevated] = a["lid"][elevated]
    override["reliability"][elevated] = 0.55 + 0.45 * np.clip(
        a["deckconf"][elevated], 0, 1.0
    )
    f = fit(plan, survey, override, strength=strength, stepped=step)
    f["elevated"] = elevated
    f["hostSupport"] = a["deckconf"]
    # Keep disjoint vertical strata separate at the very same plan contact.
    if step:
        err = abs(f["ground"] - override["ground"][:, None, :])
        f["ground"] = np.where(err > 1.15, override["ground"][:, None, :], f["ground"])
        f["bottom"] = f["ground"].min(2) - 0.20
        f["top"] = np.where(
            abs(f["top"] - override["crest"][:, None]) > 1.7,
            np.where(override["usable"][:, None], override["crest"][:, None], f["top"]),
            f["top"],
        )
        f["top"] = np.maximum(f["top"], f["bottom"] + 0.22)
        f["topmid"] = f["top"].mean(1)
        f["base"] = f["bottom"].mean(1)
        f["foot"] = f["ground"].mean(1)
    nudge = None
    if width != "default":
        s, t = plan["pairs"].T // 2
        ok = a["reliablewidth"] & override["usable"]
        w = np.where(ok, np.clip(a["capw"], 0.11, 0.8), f["width"])
        if width in ("fraction", "move", "narrow"):
            if width == "narrow":
                w = np.clip(w - 0.055, 0.10, 0.8)
            f["width"] = link_fit(w, 0.10 + 0.70 * ok, s, t, 1.00, 0.10)
            if width == "move":
                nudge = (
                    link_fit(
                        np.where(ok, a["capmid"], 0.0), 0.25 + 0.6 * ok, s, t, 0.7, 0.08
                    )
                    * 0.5
                )
        elif width == "constant":
            f["width"] = np.where(survey["retaining"], 0.30, 0.24)
        else:
            raise ValueError(width)
    if adjust == "line":
        f["xy"] = centres(plan, nudge)[plan["edge"]]
    return f


def record(label, plan, f, options):
    dst = home / "model" / (label + ".npz")
    if dst.exists():
        raise FileExistsError(dst)
    for k in ["xy", "width", "top", "bottom", "foot", "slope"]:
        assert np.isfinite(f[k][f["active"]]).all(), k
    assert np.all(f["top"] > f["bottom"])
    np.savez(dst, **f)
    a = f["active"]
    record = {
        "name": label,
        "method": options,
        "reachable": int(a.sum()),
        "ways": len(np.unique(plan["way"][a])),
        "networks": len(np.unique(plan["network"][a])),
        "usable": int((a & f["usable"]).sum()),
        "occludedCrest": int((a & f.get("occluded", False)).sum()),
        "elevated": int((a & f["elevated"]).sum()),
        "hash": hashlib.sha256(dst.read_bytes()).hexdigest(),
    }
    save(dst.with_suffix(".json"), record)
    print(record, flush=True)


def main(variants):
    plan = dict(np.load(home / "graphs/plan.npz"))
    survey = dict(np.load(home / "graphs/survey.npz"))
    a = features(plan, survey)
    for label, opts in variants.items():
        record(label, plan, model(plan, survey, a, **opts), opts)


if __name__ == "__main__":
    main(json.loads(sys.argv[1]))
