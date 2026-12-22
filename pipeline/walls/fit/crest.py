"""Recover connected wall crest and width from competing return modes, in survey coordinates."""

import json
import sys

import numpy as np
from estimator import finite_or, link_fit, side_neighbors
from field import fitting_tiles, home
from host import centres, features, model, record
from mount import materials, mount
from ridges import features_path, propagate
from smooth import ease
from swaths import basis
from wall_profile import resolve, stitch


def getmodes(plan):
    profiles = np.full((len(plan["raw"]), 6, 22), np.nan, "f")
    available = np.zeros(len(profiles), bool)
    for tile in fitting_tiles():
        src = features_path / (tile + ".npz")
        if not src.exists():
            continue
        doc = np.load(src)
        profiles[doc["i"]] = doc["modes"]
        available[doc["i"]] = True
    return profiles, available


def vote(p, grade, ret, *, contrast=1.0, extent=1.0, highpen=0.30, disp=1.0):
    height = p[:, :, 0]
    width = p[:, :, 2]
    offset = abs(p[:, :, 3])
    central = p[:, :, 5]
    lower = p[:, :, 7]
    higher = p[:, :, 6]
    lo = np.min(grade, 1)[:, None]
    hi = np.max(grade, 1)[:, None]
    reach = np.clip(p[:, :, 9] / 1.18, 0, 1)
    n = np.clip(p[:, :, 10] / 16, 0, 1)
    density = np.clip(central / 0.46, 0, 1)
    cover = p[:, :, 18:20]
    drops = p[:, :, 14:16]
    # A cap has a lateral edge. It may have a visible drop on just one side.
    fall = drops.max(2) + 0.55 * drops.min(2)
    flat = cover.mean(2)
    broad = ease((width - 0.62) / 0.47)
    same = ease((0.19 - abs(height - lo)) / 0.13)
    score = (
        0.52 * reach
        + 0.31 * n
        + 0.40 * density
        + 0.47 * p[:, :, 12]
        + 0.28 * central
        + 0.17 * np.clip((0.065 - p[:, :, 8]) / 0.04, 0, 1)
    )
    score += contrast * (
        0.72 * fall + 0.32 * lower - 0.14 * higher - 0.45 * same - 0.28 * p[:, :, 11]
    )
    score -= extent * (0.58 * broad + 0.63 * flat)
    score -= (
        disp
        * (0.30 + np.where(ret, 0.03, 0.37)[:, None])
        * ease((offset - 0.06) / 0.22)
    )
    # Discourage a tall, unsupported return stratum but do not forbid it.
    score -= (
        highpen
        * ease((height - hi - 3.0) / 3.0)
        * (0.25 + broad + np.minimum(1.0, 2 * flat))
    )
    return np.where(np.isfinite(height), score, -15.0)


def connections(p):
    pair = np.sort(p["pairs"], axis=1)
    pair = np.unique(pair, axis=0)
    x, y = pair.T
    at = p["edge"].ravel()[x]
    assert np.array_equal(at, p["edge"].ravel()[y])
    w = np.where(p["mapnode"].ravel()[x] | p["mapnode"].ravel()[y], 0.68, 1.0)
    w *= np.where(p["degree"][at] > 2, 0.55, 1.0)
    return pair, w


def straightness(p, pair):
    _, t, _n = basis(p["raw"])
    idx = pair // 2
    tangents = t[idx] * (1.0 - 2.0 * (pair % 2))[:, :, None]
    line = -np.sum(tangents[:, 0] * tangents[:, 1], 1)
    return ease((line - 0.65) / 0.33)


def choose(
    p,
    s,
    a,
    previous,
    peaks,
    conn,
    jump=0.95,
    minimum=1.62,
    contrast=1.0,
    extent=1.0,
    highpen=0.30,
    disp=1.0,
    threshold=0.28,
    bonus=0.0,
    cohere=0.045,
    align=0.0,
    steps=11,
    missing=None,
    head=None,
    thin=None,
):
    pair, w = conn
    n = len(peaks)
    signal = vote(
        peaks,
        a["ground"],
        s["retaining"],
        contrast=contrast,
        extent=extent,
        highpen=highpen,
        disp=disp,
    )
    if head is not None:
        from headwall import pressure

        signal += pressure(peaks, a["ground"], s["retaining"], **head)
    old = previous["topmid"]
    z = finite_or(peaks[:, :, 0], old[:, None])
    # Previous hypothesis remains a low-confidence option where the first hits are uninformative.
    signal += bonus * np.exp(-0.5 * ((z - old[:, None]) / 0.13) ** 2)
    y = np.column_stack((z, old))
    half = np.concatenate(
        [np.nan_to_num(peaks[:, :, 1]) * p["length"][:, None] * 0.5, np.zeros((n, 1))],
        axis=1,
    )
    score = np.column_stack((signal, np.full(n, minimum)))
    if align:
        w = w * (1.0 + align * straightness(p, pair))
    if jump > 0:
        belief = propagate(y, half, -score, pair, jump * w, steps=steps)
    else:
        belief = -score
    label = np.argmin(belief, 1)
    hit = label < peaks.shape[1]
    row = np.arange(n)
    target = y[row, label]
    slope = half[row, label]
    opt = peaks[row, np.minimum(label, peaks.shape[1] - 1)]
    strength = np.where(
        hit, ease((score[row, label] - 0.9) / 1.65), previous["confidence"] * 0.34
    )
    # For weak choices, suppress independent vertical jitter without rounding a real step.
    u, v = pair.T // 2
    if cohere > 0:
        delta = abs(target[u] - target[v])
        robust = w * ease((0.42 - delta) / 0.25)
        target = link_fit(
            target, 0.1 + strength, u, v, robust * cohere * 6.0, 0.078, passes=7
        )
    heights = stitch(
        np.c_[target - slope, target + slope], 0.18 + strength, pair, threshold
    )
    out = {
        "hit": hit,
        "quality": strength,
        "signal": score[row, label],
        "h": heights,
        "tag": label,
        "peak": opt,
        "centroid": heights.mean(1),
    }
    if missing is not None:
        from occluded import repair

        out = repair(p, out, previous["active"], missing)
    if thin is not None:
        import strip

        out = strip.apply(p, out, previous["active"], thin)
        if "occluded" in out:
            out["occluded"] &= ~out["screen"]
    return out


def update_crest(p, s, a, previous, b):
    new = dict(a)
    ht = b["centroid"]
    near = abs(a["lid"] - ht) < 0.30
    valid = b["hit"] | previous["usable"] | b.get("occluded", False)
    new["crest"] = ht
    new["usable"] = valid
    new["reliability"] = np.where(valid, 0.42 + 0.58 * b["quality"], 0.0)
    new["lid"] = ht
    new["highcount"] = np.where(b["hit"], np.maximum(2, a["highcount"]), a["highcount"])
    new["deck"] = np.where(near, a["deck"], np.nan)
    new["deckconf"] = np.where(near, a["deckconf"], 0.0)
    return new


def update_plan(
    p,
    s,
    f,
    b,
    xy="map",
    capscale=1.0,
    wprior="common",
    middle=0.5,
    signed=False,
    corner=1.0,
    strength=0.49,
    trust=1.0,
    shrink=1.0,
    spread=0.0,
    widthpull=0.62,
):
    # The ordinary way is a centerline. A retaining edge can run on the exposed face.
    ret = s["retaining"]
    u, v = p["pairs"].T // 2
    survey = b["peak"]
    width = survey[:, 2]
    ok = b["hit"] & (width >= 0.085) & (width < 0.84) & (abs(survey[:, 3]) < 0.32)
    cred = np.where(ok, 0.2 + 0.80 * b["quality"], 0.0)
    if wprior == "class":
        nominal = np.where(ret, 0.40, 0.30)
    elif wprior == "common":
        nominal = np.full(len(ret), 0.3)
    else:
        raise ValueError(wprior)
    if spread:
        extent = np.clip(survey[:, 4] * np.sqrt(12.0), 0.7 * width, 1.5 * width)
        width = width + (extent - width) * spread
    observed = np.where(ok, np.clip(width * capscale, 0.10, 0.80), nominal)
    estimate = link_fit(observed, 0.045 + cred, u, v, widthpull, 0.086, passes=10)
    f["width"] = estimate
    gap = f["foot"][:, 1] - f["foot"][:, 0]
    upland = np.where(abs(gap) > 0.18, np.sign(gap), -1.0)
    face = np.where(ret, upland * estimate * 0.5, 0.0)
    center = np.where(ok, survey[:, 3], 0.0)
    lateral = cred * center + (1.0 - cred) * face
    if xy == "map":
        adj = np.zeros(len(ret))
    elif xy == "axis":
        adj = cred * center
    elif xy == "retaining":
        adj = np.where(ret, lateral, 0.0)
    elif xy == "face":
        adj = face
    elif xy == "both":
        adj = np.where(ret, lateral, center * 0.25 * cred)
    elif xy == "shift":
        adj = np.where(ret, center * cred, 0.0)
    elif xy == "scaled":
        adj = np.where(ret, face * middle + center * (1 - middle), 0.0)
    else:
        raise ValueError(xy)
    if not signed:
        nudge = link_fit(adj, 0.23 + cred, u, v, 0.49, 0.07, passes=9)
    else:
        # A signed plan offset changes sign if the trace is reversed. Pair the two
        # physical sides at the junction. Reversing any incident way permutes slots.
        a, c = side_neighbors(p["pairs"])
        index = p["raw"]
        _, axis, _ = basis(index)
        straight = abs((axis[u] * axis[v]).sum(1))
        we = strength * (corner + (1.0 - corner) * straight**4)
        disp = np.stack([-adj, adj], 1) * np.where(ret, trust, shrink)[:, None]
        off = link_fit(
            disp.ravel(), np.repeat(0.23 + cred, 2), a, c, 2.0 * we, 0.07, passes=9
        )
        # At a fork the two sides have different neighbors. Solve for one center.
        nudge = (off[1::2] - off[::2]) * 0.5
    f["xy"] = centres(p, nudge)[p["edge"]]
    f["capUse"] = ok
    f["nudge"] = nudge
    return f


def place_selection(p, s, a, old, b, reground, crest, plan, *, bends=False):
    if reground:
        new = update_crest(p, s, a, old, b)
        f = model(
            p, s, new, adjust="line", step=False, width="move", resolve_levels=True
        )
    else:
        f = dict(old)
    if crest is not None:
        # Only the height field is taken from the label selection. Keep minimum thickness to emit a closed cap.
        f["top"] = np.maximum(b["h"], f["bottom"] + 0.10)
        f["topmid"] = f["top"].mean(1)
        f["label"] = b["tag"]
        f["strength"] = b["quality"]
    for key in ("overhead", "heightPrior", "offsetPrior"):
        if key in b:
            f[key] = b[key]
    if "occluded" in b:
        f["occluded"] = b["occluded"]
    if plan is not None:
        f = update_plan(p, s, f, b, **plan)
    # Determine which elevated barriers belong to a measured roadway before
    # mounting. The same decision survives the later building refit.
    from bridge_support import from_context

    return from_context(p, s, f, bends=bends)


def fit_mode(
    p,
    s,
    a,
    old,
    peaks,
    conn,
    *,
    crest=None,
    plan=None,
    mount_base=True,
    reground=True,
    evidence=None,
):
    b = choose(p, s, a, old, peaks, conn, **(crest or {}))
    bends = False
    height = None
    if evidence is not None:
        opts = dict(evidence)
        bends = opts.pop("bends", False)
        height = opts.pop("height", None)
        if opts.get("layers") is not None:
            # Deciding which surface was observed needs provisional road
            # ownership. A mapped crossing alone is insufficient evidence.
            initial = place_selection(
                p, s, a, old, b, reground, crest, plan, bends=bends
            )
            protected = initial["deckAnchor"] | initial["deckUnknown"]
            opts["layers"] = dict(opts["layers"], host=protected)
        b = resolve(p, s, a, b, peaks, conn[0], **opts)
    f = place_selection(p, s, a, old, b, reground, crest, plan, bends=bends)
    if height is not None:
        from bridge_support import mapped_height
        from wall_profile import choose_height

        if height != {"policy": "rules"}:
            raise ValueError(f"Unknown wall rise configuration {height!r}")
        f = choose_height(s, f, mapped_height(p))
    if mount_base:
        f = mount(f, s, materials(f, p))
    return f


def setup():
    p = dict(np.load(home / "graphs/plan.npz"))
    s = dict(np.load(home / "graphs/survey.npz"))
    a = features(p, s)
    old = model(p, s, a, adjust="line", step=False, width="move")
    peaks, available = getmodes(p)
    assert np.all(~old["active"] | available), "missing mode coverage"
    return p, s, a, old, peaks, connections(p)


if __name__ == "__main__":
    inputs = setup()
    p = inputs[0]
    for name, options in json.loads(sys.argv[1]).items():
        g = fit_mode(*inputs, **options)
        record(name, p, g, options)
