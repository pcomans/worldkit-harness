"""All map and TIN observations, including ground samples along every original supplied trace."""

import subprocess

import numpy as np
import shapely as sh
from field import footprints, home, ledger, order, origin, read, sample, save
from ownership import covering_cells
from swaths import basis


def maps(plan):
    n = len(plan["raw"])
    ds = np.arange(-18, 19) * 0.25
    surface = np.full((n, len(ds)), np.nan, "f")
    roof = np.zeros_like(surface, bool)
    bridge = np.zeros_like(surface, bool)
    side = np.full((n, 2), np.nan, "f")
    center = np.full((n, 2), np.nan, "f")
    idx = plan["tile"]
    w = ledger("walls")
    retaining = np.array([r["kind"] == "retaining_wall" for r in w.values()])[
        plan["way"]
    ]
    thick = np.where(retaining, 0.4, 0.3)
    for j, tile in enumerate(order):
        i = np.flatnonzero(idx == j)
        if not len(i):
            continue
        c, _t, r = basis(plan["raw"][i])
        pts = c[:, None] + r[:, None] * ds[None, :, None]
        surface[i] = sample(tile, pts)
        side[i] = sample(
            tile,
            c[:, None]
            + r[:, None]
            * (0.5 * thick[i, None, None] + 0.072)
            * np.array([-1.0, 1.0])[None, :, None],
        )
        center[i] = sample(tile, plan["raw"][i].reshape(-1, 2, 2))
        data, spans = footprints(tile)
        for a, shapes in [(roof, [p for k, p in data]), (bridge, spans)]:
            if not shapes:
                continue
            area = sh.STRtree(shapes)
            flat = np.zeros(pts.shape[:2], bool)
            ii, _jj = area.query(sh.points(pts.reshape(-1, 2)), predicate="intersects")
            flat.ravel()[ii] = True
            a[i] = flat
        print(
            tile,
            len(i),
            "center gaps",
            np.sum(~np.isfinite(surface[i, 18])),
            "roof",
            roof[i, 18].sum(),
            flush=True,
        )
    np.savez(
        home / "graphs/survey.npz",
        dem=surface,
        building=roof,
        span=bridge,
        offset=ds,
        foot=side,
        ends=center,
        retaining=retaining,
    )


def profiles(plan):
    w = ledger("walls")
    # Default control uses untouched barrierTops and published class dimensions, no eligibility or validation.
    a = np.array(
        [
            [*p, *q, i]
            for i, r in enumerate(w.values())
            for p, q in zip(r["line"], r["line"][1:])
        ]
    )
    lengths = np.linalg.norm(a[:, :2] - a[:, 2:4], axis=1)
    samples = 1 + np.ceil(lengths / 0.25).astype("i")
    segid = np.repeat(np.arange(len(a)), samples)
    offset = np.r_[0, np.cumsum(samples)]
    frac = (np.arange(len(segid)) - offset[segid]) / (samples[segid] - 1)
    xy = a[segid, :2] + frac[:, None] * (a[segid, 2:4] - a[segid, :2])
    tile = covering_cells(np.array([origin(t) for t in order]), xy)
    z = np.full(len(xy), np.nan)
    for j, t in enumerate(order):
        ii = tile == j
        z[ii] = sample(t, xy[ii])
    segments = {
        "samples": samples,
        "lengths": lengths,
        "ways": np.array(list(w)),
        "height": z,
        "way": a[:, 4].astype("i"),
        "points": a[:, :4],
        "offset": offset,
    }
    np.savez(home / "graphs/control_input.npz", **segments)
    print("profile samples", len(xy), "missing", np.sum(~np.isfinite(z)), flush=True)
    if np.any(~np.isfinite(z)):
        raise ValueError("missing map profile elevation")
    inp = home / "graphs/class.input.json"
    out = home / "graphs/class.out.json"
    save(
        inp,
        [
            [k, r["kind"], r["line"], z[offset[i] : offset[j]].tolist()]
            for (k, r), i, j in zip(
                w.items(),
                np.r_[0, np.cumsum([len(r["line"]) - 1 for r in w.values()])[:-1]],
                np.cumsum([len(r["line"]) - 1 for r in w.values()]),
            )
        ],
    )
    subprocess.run(["node", str(home / "class.mjs"), str(inp), str(out)], check=True)
    data = read(out)
    assert list(data) == list(w)
    # Preserve the exact default runs, including intermediate kinks. Evaluate at the fixed unsnapped station.
    top = np.zeros((len(plan["raw"]), 2))
    bottom = top.copy()
    middle = top.copy()
    raw = plan["raw"].reshape(-1, 2, 2)
    starts = np.r_[0, np.cumsum(np.bincount(plan["way"]))]
    # Station ids are grouped by network, so gather by stable sort.
    ids = np.argsort(plan["way"], kind="stable")
    for i, (key, r) in enumerate(w.items()):
        sel = ids[starts[i] : starts[i + 1]]
        assert (plan["way"][sel] == i).all()
        d = np.r_[0, np.cumsum(plan["length"][sel])]
        runs = np.array(data[key])
        lens = np.linalg.norm(runs[:, 3:5] - runs[:, :2], axis=1)
        s = np.r_[0, np.cumsum(lens)]
        assert abs(s[-1] - d[-1]) < 0.001
        top[sel] = np.interp(np.c_[d[:-1], d[1:]], s, np.r_[runs[:, 2], runs[-1, 5]])
        mid = (d[:-1] + d[1:]) * 0.5
        middle[sel, 0] = np.interp(mid, s, np.r_[runs[:, 2], runs[-1, 5]])
        byrun = np.searchsorted(s[1:], mid)
        bottom[sel] = top[sel] - runs[byrun, 6, None]
        middle[sel, 1] = middle[sel, 0] - runs[byrun, 6]
    survey = np.load(home / "graphs/survey.npz")
    foot = survey["foot"]
    width = np.where(survey["retaining"], 0.4, 0.3)
    np.savez(
        home / "model/control.npz",
        top=top,
        bottom=bottom,
        topmid=middle[:, 0],
        base=middle[:, 1],
        foot=foot,
        xy=raw,
        width=width,
    )
    print(len(w), "mapped class controls", sum(map(len, data.values())), "top runs")


if __name__ == "__main__":
    plan = dict(np.load(home / "graphs/plan.npz"))
    if not (home / "graphs/survey.npz").exists():
        maps(plan)
    profiles(plan)
