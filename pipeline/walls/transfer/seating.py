"""Seat fitted parapets on the graded road surface used by the player.

Ownership is established either during survey fitting or from map
relationships in the arm without wall returns. Reconcile both with
the reconstructed slab that will actually be drawn.
"""

import numpy as np
import shapely as sh


def _intersections(centers, ax, triangles, reach):
    """Cut every nearby upward triangle with a transverse vertical plane."""
    normal = np.cross(
        triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]
    )
    if not np.isfinite(triangles).all() or np.any(normal[:, 2] <= 0):
        raise ValueError("Invalid road cap")
    tree = sh.STRtree(sh.polygons(triangles[:, :, :2]))
    i, j = tree.query(sh.points(centers), predicate="dwithin", distance=reach)
    d = triangles[j, :, :2] - centers[i, None]
    u = ax[i]
    along = (d * u[:, None]).sum(2)
    across = d[:, :, 1] * u[:, None, 0] - d[:, :, 0] * u[:, None, 1]
    # Intersections with the three directed triangle edges. For an edge
    # in the cutting plane, its other two edges supply both endpoints.
    end = np.roll(along, -1, axis=1)
    good = (end * along <= 0) & (abs(end - along) > 1.0e-10)
    t = np.divide(along, along - end, where=good, out=np.zeros_like(along))
    hit = across + t * (np.roll(across, -1, axis=1) - across)
    low = np.where(good, hit, np.inf).min(1)
    high = np.where(good, hit, -np.inf).max(1)
    m = (high - low > 1.0e-6) & (high >= -reach) & (low <= reach)
    return i[m], j[m], low[m], high[m], normal


def direct_seats(model):
    """Primary and secondary slab assignments needing an actual contact."""
    direct = model["seatedDeck"] & ~model["deckInferred"]
    if (
        (model["deckAnchor"] & ~model["seatedDeck"])
        | (model["deckInferred"] & ~model["deckAnchor"])
        | (model["deckUnknown"] & model["seatedDeck"])
    ).any():
        raise ValueError("Inconsistent road assignment")
    return direct


def approach(q, rows, station, triangle, lo, hi, offset, z, cross, prior):
    """Trace the chosen road's continuous cross section towards the wall.

    The survey request can lie metres inside the playing surface. Stop
    on its near edge or at the wall. A split carriageway or another
    level cannot bridge a break in the section.
    """
    group = np.searchsorted(station[q], station[rows])
    edge = np.clip(0.0, lo, hi)
    level = z + (edge - offset) * cross
    legal = abs(level - prior) <= 1.5
    result = q.copy()
    x = offset[q].copy()
    y = z[q].copy()
    # Each iteration moves at least one frontier to a closer triangle
    # endpoint. Changes in height are tested where the intervals meet.
    while True:
        where = x[group]
        possible = (
            (where >= lo[rows] - 0.005)
            & (where <= hi[rows] + 0.005)
            & (edge[rows] * where >= 0)
            & (abs(edge[rows]) < abs(where) - 1.0e-8)
            & legal[rows]
        )
        j = rows[possible]
        if not len(j):
            break
        i = group[possible]
        delta = abs(z[j] + (x[i] - offset[j]) * cross[j] - y[i])
        same = delta <= 0.04
        if not same.any():
            break
        j, i, delta = (a[same] for a in (j, i, delta))
        ranked = np.lexsort((triangle[j], delta, abs(edge[j]), i))
        i, first = np.unique(i[ranked], return_index=True)
        k = j[ranked[first]]
        result[i] = k
        x[i] = edge[k]
        y[i] = level[k]
    offset[result] = x
    z[result] = y
    return result


def follow_grade(plan, model, f):
    """Move existing inferred pieces with their original two graded anchors.

    Inference has already checked the supporting span, side, survey gap
    and clearance. Reconstruct only that path. Missing or ambiguous
    contacts must not turn extrapolation into an observation.
    """
    inside = model["deckInferred"]
    if not inside.any():
        return
    edge = plan["edge"]
    joins = {}
    for i, e in enumerate(edge):
        for side, node in enumerate(e):
            joins.setdefault(node, []).append((i, side))
    old = model["bottom"]
    xy = model["xy"]
    length = np.linalg.norm(xy[:, 1] - xy[:, 0], axis=1)
    fixed = f["deckContact"] & model["deckAnchor"]
    owner = model.get("deckOwner")
    for first in np.flatnonzero(fixed):
        for end in (0, 1):
            last, at = first, end
            path = []
            distance = 0.0
            while True:
                pair = joins[edge[last, at]]
                if len(pair) != 2:
                    break
                k, start = pair[0] if pair[1] == (last, at) else pair[1]
                if (
                    abs(old[k, start] - old[last, at]) > 1.0e-5
                    or np.linalg.norm(xy[k, start] - xy[last, at]) > 1.0e-5
                ):
                    break
                if not inside[k]:
                    if not path or not fixed[k] or k <= first:
                        break
                    if owner is not None and owner[first] != owner[k]:
                        break
                    a = f["bottom"][first, end]
                    b = f["bottom"][k, start]
                    if abs(a - b) > 0.20 + 0.12 * distance:
                        break
                    for station, reverse, s in path:
                        t = np.array([s, s + length[station]]) / distance
                        target = a + (b - a) * (t[::-1] if reverse else t)
                        f["top"][station] += target - old[station]
                        f["bottom"][station] = target
                    break
                if length[k] < 1.0e-6 or distance + length[k] > 8.0:
                    break
                path.append((k, start, distance))
                distance += length[k]
                last, at = k, 1 - start


def unmounted(model):
    return {
        **model,
        "top": model["top"].copy(),
        "bottom": model["bottom"].copy(),
        "deckOffset": np.zeros_like(model["deckOffset"]),
        "deckContact": np.zeros_like(model["deckAnchor"]),
        "deckTriangle": np.full(len(model["deckAnchor"]), -1, int),
    }


def sections(model, direct, caps):
    """Candidate road contacts at each perpendicular through a wall."""
    xy = model["xy"][direct]
    v = xy[:, 1] - xy[:, 0]
    size = np.linalg.norm(v, axis=1)
    u = v / size[:, None]
    left = np.stack([-u[:, 1], u[:, 0]], axis=1)
    center = xy.mean(1)
    ii, k, lo, hi, normal = _intersections(center, u, caps, 9.0)
    i = direct[ii]
    wanted = model["deckOffset"][i]
    offset = np.clip(wanted, lo, hi)
    pt = center[ii] + left[ii] * offset[:, None]
    grad = -normal[k, :2] / normal[k, 2, None]
    z = caps[k, 0, 2] + ((pt - caps[k, 0, :2]) * grad).sum(1)
    slope = (u[ii] * grad).sum(1)
    cross = (left[ii] * grad).sum(1)
    return i, k, lo, hi, offset, z, slope, cross, size[ii]


def join_bases(plan, chosen, base):
    """Co-located ends on the same level should agree even at tile cuts."""
    nodes = plan["edge"][chosen].ravel()
    rank = np.argsort(nodes, kind="stable")
    pair = np.flatnonzero(np.diff(nodes[rank]) == 0)
    pair = pair[(~np.isin(pair - 1, pair)) & (~np.isin(pair + 1, pair))]
    a, b = rank[pair], rank[pair + 1]
    flat = base.ravel()
    same = abs(flat[a] - flat[b]) < 0.35
    a, b = a[same], b[same]
    flat[a] = flat[b] = (flat[a] + flat[b]) * 0.5


def bind(plan, model, caps, check):
    """Retain the rise. Never extend a plate over unsurveyed space."""
    f = unmounted(model)
    direct = np.flatnonzero(direct_seats(model))
    if not len(direct) or not len(caps):
        return f
    i, k, lo, hi, offset, z, slope, cross, size = sections(model, direct, caps)
    wanted = model["deckOffset"][i]
    previous = model["bottom"][i].mean(1)
    delta = abs(z - previous)
    # The opposite carriageway cannot become our support merely because
    # its top happens to be a better height match.
    half = model["width"][i] * 0.5
    keep = (
        (abs(offset) <= np.where(model["deckAnchor"][i], 9.0, 1.25))
        & (delta <= 1.5)
        & (np.hypot(slope, cross) < 0.4)
        & ((wanted * offset >= 0) | (abs(wanted) <= half) | (abs(offset) <= half))
    )
    if not keep.any():
        return f
    rows = np.flatnonzero(keep)
    score = abs(offset - wanted) + 0.4 * delta
    order = rows[np.lexsort((k[rows], score[rows], i[rows]))]
    _, at = np.unique(i[order], return_index=True)
    q = order[at]
    q = approach(q, rows, i, k, lo, hi, offset, z, cross, previous)
    # A primary plate on the same side was already checked up to the
    # surveyed edge. Check every new or extended footprint, even a few
    # centimetres past the body. A secondary seat has no such evidence.
    extra = (abs(offset[q]) > half[q]) & (
        (abs(offset[q]) > abs(wanted[q])) | ~model["deckAnchor"][i[q]]
    )
    if extra.any():
        e = q[extra]
        ok = np.ones(len(q), bool)
        ok[extra] = check(i[e], z[e], offset[e])
        q = q[ok]
    chosen = i[q]
    base = z[q, None] + slope[q, None] * size[q, None] * np.array([-0.5, 0.5])
    join_bases(plan, chosen, base)
    f["deckOffset"][chosen] = offset[q]
    f["deckContact"][chosen] = True
    f["deckTriangle"][chosen] = k[q]
    f["top"][chosen] += base - model["bottom"][chosen]
    f["bottom"][chosen] = base
    follow_grade(plan, model, f)
    return f


def cap_check(caps):
    """At a shared corner a surface must exist at this same height."""
    tree = sh.STRtree(sh.polygons(caps[:, :, :2]))
    normals = np.cross(caps[:, 1] - caps[:, 0], caps[:, 2] - caps[:, 0])

    def check(xy, z):
        i, j = tree.query(sh.points(xy), predicate="intersects")
        slope = -normals[j, :2] / normals[j, 2, None]
        h = caps[j, 0, 2] + ((xy[i] - caps[j, 0, :2]) * slope).sum(1)
        result = np.zeros(len(z), bool)
        result[i[abs(h - z[i]) < 0.15]] = True
        return result

    return check


def reconcile(plan, model, geom, supports, records, map_hosts=None):
    """Recompute only the short bearing plates at direct wall/road contacts."""
    from bridge_support import building_index, edges

    if any(
        "decks" not in row
        or "deckColours" not in row
        or len(row["decks"]) != len(row["deckColours"])
        for row in records
    ):
        raise ValueError(
            "Missing extracted deck surfaces or colours, run extract again"
        )
    for key in ("bottom", "top"):
        if not np.array_equal(geom[key], model[key]):
            raise ValueError(f"Different wall and solid {key}")
    triangles = np.asarray(
        [tri for row in records for tri in row["decks"]], float
    ).reshape(-1, 3, 3)
    colours = np.asarray(
        [c for row in records for c in row["deckColours"]], float
    ).reshape(-1, 3)
    if not np.isfinite(colours).all() or ((colours < 0) | (colours > 1)).any():
        raise ValueError("Invalid deck surface colour")
    buildings = building_index()
    rise = model["top"] - model["bottom"]
    if "mapRise" in model:
        from parapets import existing, seat

        if map_hosts is None or any(
            "roofs" not in row or "upright" not in row for row in records
        ):
            raise ValueError(
                "Map placement needs bridge outlines, roof and upright faces, repeat extract"
            )
        roofs = np.asarray([t for row in records for t in row["roofs"]], float).reshape(
            -1, 3, 3
        )
        f = seat(plan, model, triangles, map_hosts, roofs)
        faces = np.asarray(
            [t for row in records for t in row["upright"]], float
        ).reshape(-1, 3, 3)
        f["provided"] = existing(f, faces)
        # A ground wall extends into soil. Only its above-ground rise
        # belongs on a slab. Do not carry the buried part up to the deck.
        seated = f["seatedDeck"]
        rise[seated] = model["mapRise"][seated, None]
    else:
        from bridge_support import lateral_support, obstructed, survey_sampler

        sample = survey_sampler(plan, model)

        def check(i, z, d):
            return lateral_support(model, i, z, d, sample)[0] & ~obstructed(
                model, i, d, buildings
            )

        f = bind(plan, model, triangles, check)
    placed = {**geom, "top": f["top"], "bottom": f["bottom"]}
    if not np.allclose(placed["top"] - placed["bottom"], rise):
        raise ValueError("Contact changed wall rise")
    owner = supports["station"]
    old = model["seatedDeck"][owner] & supports["plateOnly"]
    if (model["deckAnchor"][owner] & ~old).any():
        raise ValueError("Deck host unexpectedly has a solid foundation")
    # Re-emit plates from the contacts made against the graded surface.
    # In particular do not carry the earlier proxy's secondary plates.
    bearing = f["deckContact"] & ~f.get("provided", np.zeros_like(f["deckContact"]))
    plate = edges(plan, {**f, "deckAnchor": bearing})
    f["joinedDeck"] = np.zeros((len(f["deckAnchor"]), 2), bool)
    if f.get("joinDeckEdges", np.zeros(0, bool)).any():
        # The frozen fit supplies its own implementation. A plain contact
        # replay never runs the optional corner treatment.
        from bridge_support import share_edges

        f["joinedDeck"][plate["station"]] = share_edges(
            plan, f, plate, buildings, cap_check(triangles)
        )
    colour = colours[f["deckTriangle"][plate["station"]]]
    merged = {}
    for k in ("plan", "station", "way", "top", "bottom", "side", "width", "active"):
        extra = plate[k] if k != "active" else np.ones(len(plate["station"]), bool)
        merged[k] = np.concatenate([supports[k][~old], extra])
    merged["bearing"] = np.r_[np.zeros((~old).sum(), bool), np.ones(len(colour), bool)]
    merged["colour"] = np.vstack([np.zeros(((~old).sum(), 3)), colour])
    return placed, merged, f


def contact_record(f, i, length):
    """Record contact separately from modeled support, including abstentions."""
    direct = direct_seats(f)[i]
    seated = f["deckContact"][i]
    if (seated & ~direct).any():
        raise ValueError("Impossible new contact")
    return {
        "seated": float(length[seated].sum()),
        "inferred": float(length[f["deckInferred"][i]].sum()),
        "inferredBases": [
            [int(k), *map(float, f["bottom"][k])]
            for k in np.unique(i[f["deckInferred"][i]])
        ],
        "unsupported": float(length[f["deckUnknown"][i] | (direct & ~seated)].sum()),
        "stations": [
            [
                int(k),
                bool(f["deckContact"][k]),
                float(f["deckOffset"][k]),
                *map(float, f["bottom"][k]),
            ]
            for k in np.unique(i[direct])
        ],
    }
