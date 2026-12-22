"""Foundations for elevated mapped walls. The only surfaces consulted are simulated and mapped."""

import numpy as np


def materials(f, plan, variant=None):
    import shapely as sh
    from blocks import blocks
    from field import order, origin
    from scene import local_context, source_scene
    from solids import miter
    from surface import height
    from touch import sample_columns

    active = f["active"] & f["elevated"]
    i = np.flatnonzero(active)
    m = miter(f, plan)[i]
    # Three along-track samples and five lateral. The ends are just inside the attached wall.
    p = np.linspace(m[:, 0], m[:, 1], 11, axis=1)[:, [1, 5, 9]]
    t = np.linspace(p[:, :, 0], p[:, :, 1], 21, axis=2)[:, :, [1, 5, 10, 15, 19]]
    xy = t.reshape(-1, 2)
    ground = height(xy)
    base = np.repeat(
        np.linspace(f["bottom"][i, 0], f["bottom"][i, 1], 11, axis=1)[:, [1, 5, 9]],
        5,
        axis=1,
    ).ravel()
    objects = source_scene(variant=variant)[0]
    tree = sh.STRtree(sh.points(xy))
    roof = np.full(len(ground), np.nan)
    visited = np.zeros(len(ground), bool)
    for tile in order:
        cx = origin(tile)
        ctx = local_context(objects, cx - 600, cx + 600)
        for k, lo, hi in blocks(tile):
            index = tree.query(sh.box(*lo, *hi))
            p = xy[index]
            v = index[((p >= lo) & (p < hi)).all(1)]
            if not len(v):
                continue
            assert not visited[v].any()
            visited[v] = True
            roof[v] = sample_columns([], local_context(ctx, lo, hi), xy[v], base[v])[
                :, 1
            ]
    if not visited.all():
        raise ValueError(("not covered by survey", xy[~visited][:4]))
    if not np.isfinite(ground).all():
        raise ValueError(("DTM support", (~np.isfinite(ground)).sum()))
    return i, ground.reshape(-1, 3, 5), roof.reshape(-1, 3, 5)


def mount(f, survey, samples, pad=0.12):
    """Extend to the lowest supported point at each end and the shared middle."""
    i, ground, roof = samples
    current = f["bottom"][i]
    s = np.fmax(ground, roof)
    deck = survey["span"][i, 15:22].any(1) | f["deckAnchor"][i] | f["deckUnknown"][i]

    low = s.min(2)
    levels = np.minimum(low[:, [0, 2]], low[:, 1, None])
    if not np.isfinite(levels).all():
        raise ValueError("unresolved material surface")
    base = np.where(deck[:, None], current, np.minimum(current, levels - pad))
    out = dict(f)
    b = f["bottom"].copy()
    b[i] = base
    out["bottom"] = b
    out["base"] = b.mean(1)
    out["proposedFoot"] = f["foot"]
    # Proxy only; the decision is subsequently evaluated on actual terrain and actual solid coverage.
    out["foot"] = f["foot"].copy()
    out["foot"][i] = np.fmax(ground[:, 1, [0, 4]], roof[:, 1, [0, 4]])
    out["extended"] = np.any(b < f["bottom"] - 0.001, 1)
    return out
