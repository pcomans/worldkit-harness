"""Infer bridge wall ownership from the map and sit it on the player's road.

The wall height is a relative map dimension. A deck is an existing
reconstruction product, never a reference elevation or a wall return.
"""

import itertools

import numpy as np
import shapely as sh
from seating import join_bases, sections, unmounted


def ownership(inventory, roads, outlines):
    """Require sustained alignment and a bridge edge or divider relationship.

    A point crossing and a bridge polygon alone cannot tell a street wall
    from a parapet. Test the whole source way before clipping and gates.
    """
    areas = []
    for row in outlines:
        for poly in row["area"]:
            shape = sh.Polygon(poly[0], poly[1:])
            if not shape.is_valid or not shape.area:
                raise ValueError("Invalid bridge outline " + row["key"])
            areas.append((row["key"], shape))
    segments = []
    widths = []
    owners = []
    for road, line, _, width, raised, below, _ in roads:
        if raised and not below:
            for a, b in itertools.pairwise(line):
                if not np.array_equal(a, b):
                    segments.append([a, b])
                    widths.append(width)
                    owners.append(road)
    if not areas or not segments:
        return {}
    outlines = sh.STRtree([shape for _, shape in areas])
    segments = np.asarray(segments, float)
    owners = np.asarray(owners)
    paths = sh.STRtree(sh.linestrings(segments))
    width = np.array(widths)
    tangent = np.diff(segments, axis=1)[:, 0]
    length = np.linalg.norm(tangent, axis=1)
    tangent /= length[:, None]
    found = {}
    for key, row in inventory.items():
        tags = row.get("roles", {})
        if (
            row["kind"] != "wall"
            or tags.get("area") == "yes"
            or tags.get("amenity") == "bench"
            or tags.get("bridge") == "no"
            or tags.get("tunnel", "no") != "no"
            or any(
                str(tags.get(k, "")).startswith(("0", "-")) for k in ("level", "layer")
            )
        ):
            continue
        line = sh.LineString(row["line"])
        near = outlines.query(line, predicate="dwithin", distance=1.0)
        if not len(near):
            continue
        # A metre of plan tolerance at the edge allows for independent tracing.
        shapes = outlines.geometries[near]
        hits = sh.length(sh.intersection(sh.buffer(shapes, 1.0), line)) > 0
        shapes = shapes[hits]
        cover = sh.intersection(sh.buffer(sh.union_all(shapes), 1.0), line)
        if cover.length < 0.75 * line.length:
            continue
        # Equal arc-length samples keep long straight sections as influential
        # as tightly traced curves. A divider has raised ways on both sides.
        n = max(2, int(np.ceil(line.length)))
        points = sh.get_coordinates(
            sh.line_interpolate_point(line, np.linspace(0, line.length, n + 1))
        )
        axis = np.diff(points, axis=0)
        axis /= np.maximum(np.linalg.norm(axis, axis=1)[:, None], 1.0e-8)
        mid = (points[1:] + points[:-1]) / 2
        samples = sh.points(mid)
        i, j = paths.query(samples, predicate="dwithin", distance=0.5 * width.max() + 9)
        near_path = sh.distance(samples[i], paths.geometries[j]) <= width[j] * 0.5 + 9
        same = near_path & (abs((axis[i] * tangent[j]).sum(1)) > 0.91)
        i, j = i[same], j[same]
        if len(np.unique(i)) < 0.75 * n:
            continue
        # A route may bend or cross the extension of the wall well away
        # from here. Give it one side per station, at its nearest point.
        delta = segments[j, 0] - mid[i]
        along = np.clip(-(delta * tangent[j]).sum(1), 0, length[j])
        delta += tangent[j] * along[:, None]
        order = np.lexsort((j, np.linalg.norm(delta, axis=1), owners[j], i))
        same_way = owners[j[order[1:]]] == owners[j[order[:-1]]]
        first = order[np.r_[True, (np.diff(i[order]) != 0) | ~same_way]]
        left = (axis[i, 0] * delta[:, 1] - axis[i, 1] * delta[:, 0])[first]
        both = np.intersect1d(i[first[left > 0]], i[first[left < 0]])
        edge = sh.union_all(sh.boundary(shapes))
        follows = sh.dwithin(samples, edge, 2.5).mean()
        if follows >= 0.5 or len(both) >= n / 3:
            found[key] = sorted({areas[k][0] for k in near[hits]})
    return found


def continuous(plan, station, triangle, offset, base):
    """Minimize unsupported width along a way, preferring a continuous level.

    An isolated closest-point query can jump onto a crossing ramp or
    switch carriageways at every bend. Use the difference at the common
    end of two consecutive wall pieces, not the absolute world height.
    """
    order = np.lexsort((triangle, base[:, 0], abs(offset), station))
    ids, split = np.unique(station[order], return_index=True)
    choices = np.split(order, split[1:])
    starts = (plan["way"][ids[1:]] != plan["way"][ids[:-1]]) | (np.diff(ids) > 1)
    result = []
    cost = abs(offset)
    parent = np.full(len(station), -1, int)
    for a, b in zip(
        np.r_[0, np.flatnonzero(starts) + 1],
        np.r_[np.flatnonzero(starts) + 1, len(ids)],
    ):
        for t in range(a + 1, b):
            last, cur = choices[t - 1], choices[t]
            dz = abs(base[last, 1, None] - base[cur, 0])
            score = cost[last, None] + 10 * dz + (dz > 0.35) * 1.0e6
            win = score.argmin(0)
            parent[cur] = last[win]
            cost[cur] += score[win, np.arange(len(cur))]
        end = choices[b - 1]
        k = end[cost[end].argmin()]
        while k != -1:
            result.append(k)
            k = parent[k]
    return np.sort(np.array(result, int))


def blocked(roof, model, i, offset, base):
    """Check each candidate body and its plate against built roof heights.

    The plan shadow of a building under a viaduct is not an obstruction.
    A roof crossing the bearing elevation is. Use the lowest edge of the
    proposed plate and the highest corner of any touching roof triangle.
    """
    reject = np.zeros(len(i), bool)
    if roof is None or not len(roof):
        return reject
    if not np.isfinite(roof).all():
        raise ValueError("Invalid roof elevation")
    xy = model["xy"][i]
    axis = xy[:, 1] - xy[:, 0]
    normal = (
        np.column_stack([-axis[:, 1], axis[:, 0]])
        / np.linalg.norm(axis, axis=1)[:, None]
    )
    half = model["width"][i] / 2
    plate = abs(offset) > half
    near = np.where(plate, abs(offset) + 0.1, half)
    far = half + np.where(plate, 0.025, 0.0)
    toward = normal * np.where(offset < 0, -1.0, 1.0)[:, None]
    left = xy + toward[:, None] * near[:, None, None]
    right = xy - toward[:, None] * far[:, None, None]
    body = sh.polygons(np.concatenate([left, right[:, ::-1]], axis=1))
    tree = sh.STRtree(sh.polygons(roof[:, :, :2]))
    row, j = tree.query(body, predicate="intersects")
    low = base.min(1) - 0.36 * plate
    reject[row[roof[j, :, 2].max(1) >= low[row]]] = True
    return reject


def existing(f, faces):
    """Recognize a longitudinal parapet already built with the bridge.

    Only count the extent of a real face, on this level. A crossing
    beam, a guard on the next deck or a parallel line across a separate
    cycleway does not supply the wall. Do not grow a shoulder through
    an existing parapet to put a second one beyond it.
    """
    result = np.zeros_like(f["deckContact"])
    stations = np.flatnonzero(f["deckContact"])
    if not len(faces) or not len(stations):
        return result
    if not np.isfinite(faces).all():
        raise ValueError("Invalid existing face")
    # Longest projected side of each vertical triangle.
    v = faces[:, :, :2]
    spans = np.linalg.norm(v - np.roll(v, -1, axis=1), axis=2)
    rows = np.flatnonzero(spans.max(1) > 0.05)
    k = spans[rows].argmax(1)
    a, b = v[rows, k], v[rows, (k + 1) % 3]
    axis = b - a
    length = np.linalg.norm(axis, axis=1)
    axis /= length[:, None]
    tree = sh.STRtree(sh.linestrings(np.stack([a, b], axis=1)))
    xy = f["xy"][stations]
    centers = xy.mean(1)
    tangent = xy[:, 1] - xy[:, 0]
    tangent /= np.linalg.norm(tangent, axis=1)[:, None]
    reach = np.maximum(1.0, abs(f["deckOffset"][stations]))
    i, j = tree.query(sh.points(centers), predicate="dwithin", distance=reach)
    u = tangent[i]
    delta = centers[i] - a[j]
    cosine = (u * axis[j]).sum(1)
    along = np.divide(
        (delta * u).sum(1), cosine, where=abs(cosine) > 0.95, out=np.zeros_like(cosine)
    )
    diff = axis[j] * along[:, None] - delta
    side = u[:, 0] * diff[:, 1] - u[:, 1] * diff[:, 0]
    height = faces[rows[j], :, 2] - f["bottom"][stations[i]].mean(1)[:, None]
    foot, top = height.min(1), height.max(1)
    offset = f["deckOffset"][stations[i]]
    between = (side * offset > 0) & (abs(side) <= abs(offset))
    covered = (
        (abs(cosine) > 0.95)
        & (along >= 0)
        & (along <= length[j])
        & (foot >= -0.6)
        & (foot <= 0.22)
        & (top >= 0.4)
        & (top <= 2.75)
        & ((abs(side) <= 1.0) | between)
    )
    # Require close agreement somewhere on the run. A neighbouring
    # bike path may have its own parallel parapet within one metre.
    result[stations[i[covered]]] = True
    strong = np.zeros_like(result)
    strong[stations[i[covered & (between | (abs(side) <= 0.4))]]] = True
    hit = np.flatnonzero(result)
    if len(hit):
        split = (np.diff(hit) != 1) | (np.diff(f["deckOwner"][hit]) != 0)
        for run in np.split(hit, np.flatnonzero(split) + 1):
            if not strong[run].any():
                result[run] = False
    return result


def abutments(plan, model, footprint, inventory, roads, caps):
    """A retaining face at a ramp can hold up the road, not stand across it.

    Require a mapped transverse crossing and a vertical conflict with an
    actual road slab. Keep the part below the road. A face parallel to a
    bridge or well below it should be left alone.
    """
    top = model["top"].copy()
    drop = np.zeros(len(top), bool)
    paths = [
        (sh.LineString(line), width)
        for _, line, kind, width, raised, below, _ in roads
        if kind == "vehicle" and raised and not below
    ]
    if not paths or not len(caps):
        return top, drop
    routes = sh.STRtree([path for path, _ in paths])
    road = sh.STRtree(sh.polygons(caps[:, :, :2]))
    for k, key in enumerate(plan["members"]):
        item = inventory[key]
        if (
            item["kind"] != "retaining_wall"
            or item.get("roles", {}).get("area") == "yes"
        ):
            continue
        line = sh.LineString(item["line"])
        candidates = np.flatnonzero(plan["way"] == k)
        center = sh.points(model["xy"][candidates].mean(1))
        near = np.zeros(len(candidates), bool)
        for j in routes.query(line, predicate="intersects"):
            path, width = paths[j]
            for crossing in sh.get_parts(line.intersection(path)):
                if crossing.geom_type == "Point":
                    near |= sh.dwithin(center, crossing, width)
        ids = candidates[near]
        if not len(ids):
            continue
        # Include both edges of the solid, including a mitred outside corner.
        corners = footprint[ids][:, [0, 1, 1, 0], [0, 0, 1, 1]]
        idx, j = road.query(sh.polygons(corners), predicate="intersects")
        i = ids[idx]
        tri = caps[j]
        normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        grade = -normal[:, :2] / normal[:, 2:]
        delta = footprint[i] - tri[:, 0, None, None, :2]
        height = tri[:, 0, 2, None] + (delta * grade[:, None, None]).sum(3).min(2)
        same = (model["bottom"][i] - height).min(1) <= 0.4
        # Stay clear after the independent quantization of the two meshes.
        np.minimum.at(top, i[same], height[same] - 0.04)
        drop[ids] = (top[ids] <= model["bottom"][ids] + 0.01).any(1)
    return top, drop


def seat(plan, model, caps, hosts, roofs):
    """Use a continuous band of graded road. Withhold unsupported pieces."""
    if model["seatedDeck"].any() or model["deckOffset"].any():
        raise ValueError("Unexpected prior deck placement in map arm")
    f = unmounted(model)
    raised = np.isin(plan["members"], list(hosts))[plan["way"]]
    f.update(
        elevated=model["elevated"] | raised,
        withheld=raised.copy(),
        deckOwner=plan["way"],
        joinDeckEdges=raised,
        deckAnchor=np.zeros_like(raised),
        seatedDeck=np.zeros_like(raised),
    )
    if not raised.any() or not len(caps):
        return f
    i, k, _, _, offset, z, slope, cross, length = sections(
        model, np.flatnonzero(raised), caps
    )
    base = z[:, None] + slope[:, None] * length[:, None] * np.array([-0.5, 0.5])
    keep = (
        (np.hypot(slope, cross) < 0.4)
        & (abs(offset) <= 9)
        & ~blocked(roofs, model, i, offset, base)
    )
    if not keep.any():
        return f
    i, k, offset, base = (a[keep] for a in (i, k, offset, base))
    q = continuous(plan, i, k, offset, base)
    chosen, base = i[q], base[q]
    join_bases(plan, chosen, base)
    f["deckOffset"][chosen] = offset[q]
    f["deckContact"][chosen] = True
    f["deckTriangle"][chosen] = k[q]
    f["withheld"][chosen] = False
    f["deckAnchor"][chosen] = True
    f["seatedDeck"][chosen] = True
    f["bottom"][chosen] = base
    f["top"][chosen] = base + model["mapRise"][chosen, None]
    return f
