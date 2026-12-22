"""Attach elevated wall feet to the nearest height-compatible reconstructed span.
Only use the survey-fit wall and mapped, reconstructed structures. Preserve the opening.
"""

import numpy as np
import shapely as sh
from blocks import blocks
from bridge_support import building_index, edges, share_edges
from field import fitting_tiles, home, origin, read, save
from host import record
from hostmesh import variant
from scene import flat_caps, local_context, source_scene, supports_for, wall_caps
from solids import box, generate, miter
from surface import height
from swaths import basis
from touch import sample_columns
from treatment import identical_land


def landings(xy, foot, top, slabs, reach, vertical):
    c, _t, n = basis(xy.reshape(-1, 4))
    rays = sh.linestrings(np.stack([c - reach * n, c + reach * n], axis=1))
    g = sh.polygons(slabs[:, :, :2])
    tree = sh.STRtree(g)
    sel, k = tree.query(rays, predicate="intersects")
    hits = sh.intersection(g[k], rays[sel])
    # Nearest actual contact and another 2 cm toward the triangle interior if possible.
    coords = sh.get_coordinates(sh.shortest_line(sh.points(c[sel]), hits)).reshape(
        -1, 2, 2
    )[:, 1]
    dist = np.sum((coords - c[sel]) * n[sel], 1)
    direction = np.where(dist < 0.0, -1.0, 1.0)
    z = slabs[k]
    normal = np.cross(z[:, 1] - z[:, 0], z[:, 2] - z[:, 0])
    y = z[:, 0, 2] + np.sum((z[:, 0, :2] - coords) * normal[:, :2], 1) / normal[:, 2]
    delta = abs(foot[sel] - y)
    ok = (delta < vertical) & (top[sel] > y + 0.14) & (abs(dist) < reach)
    order = np.flatnonzero(ok)
    loss = abs(dist) + 0.67 * delta
    rank = np.lexsort((k[order], loss[order], sel[order]))
    ii = order[rank]
    i, j = np.unique(sel[ii], return_index=True)
    idx = ii[j]
    return i, n[i] * direction[idx, None], y[idx], abs(dist[idx]) + 0.02


def beneath(q, b, source):
    # Highest solid at or below an elevated wall base. Actual surveyed soil is sampled separately.
    c = q.mean(axis=(1, 2))
    xy = np.concatenate(
        [c[:, None], c[:, None] + 0.90 * (q.mean(1) - c[:, None])], 1
    ).reshape(-1, 2)
    z = height(xy)
    tree = sh.STRtree(sh.points(xy))
    for t in fitting_tiles():
        a = origin(t)
        m = local_context(source, a - 600, a + 600)
        for key, lo, hi in blocks(t):
            j = tree.query(sh.box(*lo, *hi))
            p = xy[j]
            v = j[((p >= lo) & (p < hi)).all(1)]
            if len(v):
                z[v] = np.fmax(
                    z[v],
                    sample_columns([], local_context(m, lo, hi), xy[v], b[v // 3])[
                        :, 1
                    ],
                )
    if not np.isfinite(z).all():
        raise ValueError("unsupported platform")
    return z.reshape(-1, 3).max(1)


def bearing_strip(p, f, i, n, z, r):
    """Seat an upper barrier and connect its foot to the carrying surface."""
    w = 0.5 * f["width"][i]
    pos = f["xy"][i]
    side = (np.sum(n * basis(pos.reshape(-1, 4))[2], 1) > 0.0).astype(int)
    f["bottom"][i] = z[:, None] - 0.12
    f["base"] = f["bottom"].mean(1)
    q = np.empty((len(i), 2, 2, 2))
    q[np.arange(len(i)), :, side] = (
        pos + n[:, None] * np.maximum(r + 0.12, w + 0.04)[:, None, None]
    )
    q[np.arange(len(i)), :, 1 - side] = pos - n[:, None] * (w + 0.025)[:, None, None]
    roof = np.repeat(z[:, None], 2, axis=1)
    return {
        "plan": q,
        "station": i,
        "way": p["way"][i],
        "top": roof,
        "bottom": roof - 0.36,
        "width": np.maximum(r + 0.12, w + 0.04) + w + 0.025,
        "side": side,
    }


def seat(parent, name, *, gap=0.12, reach=1.25, vertical=1.35):
    p = dict(np.load(home / "graphs/plan.npz"))
    s = np.load(home / "graphs/survey.npz")
    model = dict(np.load(home / "model" / (parent + ".npz")))
    rec = read(home / "model" / (parent + ".json"))
    extra = supports_for(parent)
    cap, meshes, meta = source_scene(True, variant(parent))
    spans = [
        flat_caps(t, thick=0.4)[:, :, :3]
        for t, r in zip(meshes, meta, strict=True)
        if r["kind"] == "deck"
    ]
    tri = np.concatenate(spans) if spans else np.empty((0, 3, 3))
    surface = np.concatenate(
        [cap, wall_caps(extra["plan"], extra["top"], extra["bottom"])]
    )
    ii = np.flatnonzero(
        model["active"]
        & model["elevated"]
        & ~model["deckAnchor"]
        & ~model["deckUnknown"]
        & s["span"][:, 10:27].any(1)
    )
    g = beneath(miter(model, p)[ii], model["base"][ii], surface)
    distance = model["base"][ii] - g
    print(
        "span vicinity elevated",
        len(ii),
        "unsupported",
        sum(distance > 0.2),
        flush=True,
    )
    f = dict(model)
    f["bottom"] = model["bottom"].copy()
    output = {k: v.copy() for k, v in extra.items()}
    ids = ii[distance > gap]
    j, n, z, r = landings(
        f["xy"][ids],
        f["base"][ids],
        f["top"][ids].min(1),
        tri,
        reach,
        vertical,
    )
    i = ids[j]
    # A wall inside a deck sits just inside its top. Only add a bearing strip where the deck misses it.
    sel = r > 0.55 * (0.5 * f["width"][i])
    data = bearing_strip(p, f, i, n, z, r)
    f["seatedDeck"] = f["deckAnchor"].copy()
    f["seatedDeck"][i] = True
    strip = edges(p, f)
    if f.get("joinDeckEdges", np.zeros(0, bool)).any():
        share_edges(p, f, strip, building_index())
    if (f["deckAnchor"] | f["deckUnknown"])[extra["station"]].any():
        raise ValueError("A deck wall has a duplicate foundation")

    def component(sheet, key, dtype):
        if key in sheet:
            return sheet[key]
        return np.full(
            len(sheet["station"]), key in ["plateOnly", "active", "inferred"], dtype
        )

    for key, prior in output.items():
        selected = component(data, key, prior.dtype)[sel]
        edge = component(strip, key, prior.dtype)
        output[key] = np.concatenate([prior, selected, edge])
    assert identical_land(f, model)
    box(output["plan"], output["top"], output["bottom"])
    record(name, p, f, rec["method"])
    generate(name)
    info = read(home / "model" / (name + ".json"))
    from ledge import support_stats

    support = dict(
        rec["supports"],
        parent=parent,
        **support_stats(p, output),
        edgeBrackets=int(sel.sum()),
        edgeSeats=len(i),
        deckBarriers=int(f["deckAnchor"].sum()),
        deckInferred=int(f["deckInferred"].sum()),
        deckUnknown=int(f["deckUnknown"].sum()),
        deckReturns=int(f["deckReturn"].sum()),
        deckExtensions=len(strip["station"]),
        edgeRule={"gap": gap, "reach": reach, "vertical": vertical},
    )
    info.update(
        hostVariant=variant(parent), landSource=rec["landSource"], supports=support
    )
    np.savez_compressed(home / "geometry/supports" / (name + ".npz"), **output)
    save(home / "model" / (name + ".json"), info)
    print(
        "deck-bearing",
        name,
        len(i),
        "brackets",
        sum(sel),
        "m",
        p["length"][i].sum(),
        flush=True,
    )
