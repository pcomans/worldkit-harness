"""Fit mapped barriers to the elevated roadway that carries them.

A road centreline has an approximate width. A nearby plan crossing alone is
insufficient. Check parallel alignment, vertical agreement, surface returns
between the wall and road, and connected length before seating the barrier.
"""

import numpy as np
import shapely as sh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def _bends(centers, tangent, slabs, widths, owners, reach, u, span):
    """Project onto the vertex where both perpendicular feet miss a convex bend.

    The open sector at an interior joint belongs to the common road.
    No extra reach at a free end, ambiguous intersection or change of owner.
    """
    from scipy.spatial import cKDTree

    ends = slabs.reshape(-1, 3)
    neighbors = cKDTree(ends).query_pairs(0.01, output_type="ndarray")
    a, b = neighbors.T
    degree = np.bincount(neighbors.ravel(), minlength=len(ends))
    ia, ib = a // 2, b // 2
    ok = (
        (degree[a] == 1)
        & (degree[b] == 1)
        & (ia != ib)
        & (owners[ia] == owners[ib])
        & (abs(widths[ia] - widths[ib]) < 0.02)
    )
    a, b, ia, ib = (x[ok] for x in (a, b, ia, ib))
    v = 0.5 * (ends[a] + ends[b])
    # Tangents pointing into the joint then out of it, including reversed ways.
    orient_a = 2 * (a % 2) - 1
    orient_b = 1 - 2 * (b % 2)
    toward = u[ia] * orient_a[:, None]
    away = u[ib] * orient_b[:, None]
    slope = (slabs[:, 1, 2] - slabs[:, 0, 2]) / span
    incoming = slope[ia] * orient_a
    outgoing = slope[ib] * orient_b
    limit = np.cos(np.deg2rad(20))
    legal = (
        ((toward * away).sum(1) >= limit)
        & (abs(incoming) < 0.4)
        & (abs(outgoing) < 0.4)
        & (abs(incoming - outgoing) < 0.2)
    )
    idx = np.flatnonzero(legal)
    tree = sh.STRtree(sh.points(v[idx, :2]))
    i, q = tree.query(
        sh.points(centers), predicate="dwithin", distance=reach + widths.max() / 2
    )
    q = idx[q]
    d = centers[i] - v[q, :2]
    w = tangent[i]
    c1 = (w * toward[q]).sum(1)
    c2 = (w * away[q]).sum(1)
    cut = ((d * toward[q]).sum(1) > 0) & ((d * away[q]).sum(1) < 0)
    along = (d * w).sum(1)
    across = d[:, 1] * w[:, 0] - d[:, 0] * w[:, 1]
    radius = 0.5 * widths[ia[q]]
    # Intersect the wall normal with the nominal radius of the turn.
    gap = abs(across) - np.sqrt(np.maximum(0.0, radius**2 - along**2))
    good = (
        cut
        & (abs(c1) >= limit)
        & (abs(c2) >= limit)
        & (abs(along) <= radius)
        & (gap <= reach)
    )
    j = ia[q]
    grade = 0.5 * (c1 * incoming[q] + c2 * outgoing[q])
    cosine = np.minimum(abs(c1), abs(c2))
    return tuple(
        x[good]
        for x in (
            i,
            j,
            v[q, 2],
            grade,
            gap,
            cosine,
            -np.sign(across) * np.maximum(0.0, gap),
            -np.sign(across),
        )
    )


def _matches(centers, tangent, crest, dimensions, slabs, widths, reach, owners=None):
    """Relate an observation to a road segment in plan AND height.

    Work with every level of a stacked road. The projection has to be on the
    segment, so the strip toward it cannot fill the space beyond an abutment.
    """
    ax = slabs[:, 1, :2] - slabs[:, 0, :2]
    span = np.linalg.norm(ax, axis=1)
    if not (span > 0).all() or not (widths > 0).all() or not np.isfinite(slabs).all():
        raise ValueError("Invalid reconstructed deck segment")
    u = ax / span[:, None]
    points = sh.points(centers)
    tree = sh.STRtree(sh.linestrings(slabs[:, :, :2]))
    i, j = tree.query(points, predicate="dwithin", distance=reach + widths.max() / 2)
    rel = centers[i] - slabs[j, 0, :2]
    along = (rel * u[j]).sum(1)
    across = u[j, 0] * rel[:, 1] - u[j, 1] * rel[:, 0]
    gap = abs(across) - widths[j] / 2
    cosine = (tangent[i] * u[j]).sum(1)
    good = (
        (abs(cosine) >= np.cos(np.deg2rad(20)))
        & (along >= 0)
        & (along <= span[j])
        & (gap <= reach)
    )
    i, j, along, gap, across, cosine = (
        x[good] for x in (i, j, along, gap, across, cosine)
    )
    grade = (slabs[j, 1, 2] - slabs[j, 0, 2]) / span[j]
    level = slabs[j, 0, 2] + along * grade
    axis = grade * cosine
    signed = -np.sign(across) * np.maximum(gap, 0.0) / cosine
    side = -np.sign(across * cosine)
    count = len(i)
    if owners is not None:
        bends = _bends(centers, tangent, slabs, widths, owners, reach, u, span)
        direct = i, j, level, axis, gap, cosine, signed, side
        i, j, level, axis, gap, cosine, signed, side = (
            np.concatenate([a, b]) for a, b in zip(direct, bends, strict=True)
        )
        grade = np.r_[grade, bends[3]]
    rise = crest[i] - level
    nominal = np.where(np.isfinite(dimensions[i]), dimensions[i], 1.0)
    # Prefer the measured level. Do not snap a wall several storeys away.
    dz = abs(rise - nominal)
    score = dz + 0.10 * np.maximum(gap, 0.0) + 4.0 * (1 - abs(cosine))
    g = np.flatnonzero((dz < 3.0) & (abs(grade) < 0.4))
    # Positive offset is to the left of the directed wall, negative right.
    return (
        i[g],
        level[g],
        axis[g],
        signed[g],
        score[g],
        j[g],
        side[g],
        g >= count,
    )


def _runs(plan, i, ends, ok, owner):
    """Use shared map nodes, including across reversed ways. No spatial pooling."""
    nodes = plan["edge"][i]
    ii = np.argsort(nodes.ravel(), kind="stable")
    # A mixed-level junction may have three or more incidences. Compare
    # every pair, including compatible neighbors separated in input order.
    keys = nodes.ravel()[ii]
    pairs = []
    for step in range(1, len(keys)):
        same = keys[step:] == keys[:-step]
        if not same.any():
            break
        pairs.append(np.stack([ii[:-step][same], ii[step:][same]]))
    u, v = np.concatenate(pairs, axis=1) if pairs else np.zeros((2, 0), dtype=int)
    a, b = u // 2, v // 2
    level = ends.mean(1)
    join = ok[a] & ok[b] & (abs(level[a] - level[b]) <= 0.55)
    # Separate ways can describe one continuous supporting road. Compare
    # projected grades at the shared node before pooling their evidence.
    join &= (owner[a] == owner[b]) | (abs(ends.ravel()[u] - ends.ravel()[v]) <= 0.10)
    graph = coo_matrix(
        (np.ones(join.sum()), (a[join], b[join])), shape=(len(i), len(i))
    )
    labels = connected_components(graph, directed=False, return_labels=True)[1]
    lengths = np.bincount(labels, weights=plan["length"][i] * ok)
    return labels, (lengths[labels] >= 4.0) & ok


def _joint(values, nodes):
    """Share the same station endpoint on consecutive segments."""
    _, j = np.unique(nodes.ravel(), return_inverse=True)
    j = j.ravel()
    return (np.bincount(j, weights=values.ravel()) / np.bincount(j))[j].reshape(
        nodes.shape
    )


def _turns(plan, model, f, joins, allowed, direction, length, direct):
    """Follow the end of an unmarked barrier back to its opposite run.

    The short transverse face lacks parallel roadway evidence. The two
    surveyed runs constrain its feet, without implying any lateral slab.
    Keep the result in the unknown-contact count, even on a closed outline.
    """
    edge = plan["edge"]
    for start in np.flatnonzero(direct & allowed):
        for end in (0, 1):
            a, at = start, end
            gap = []
            distance = 0.0
            while True:
                pair = joins[edge[a, at]]
                if len(pair) != 2:
                    break
                j, n = pair[0] if pair[1] == (a, at) else pair[1]
                if not allowed[j] or plan["way"][j] != plan["way"][start]:
                    break
                if direct[j]:
                    incoming = direction[start] * (2 * end - 1)
                    outgoing = direction[j] * (1 - 2 * n)
                    if not gap or j <= start or incoming @ outgoing > -0.5:
                        break
                    b0 = f["bottom"][start, end]
                    b1 = f["bottom"][j, n]
                    if abs(b0 - b1) > min(0.6, 0.2 + 0.12 * distance):
                        break
                    rows, reverse = np.array(gap).T
                    s = np.r_[0.0, np.cumsum(length[rows])] / distance
                    base = b0 + (b1 - b0) * s
                    foot = np.column_stack([base[:-1], base[1:]])
                    foot[reverse == 1] = foot[reverse == 1, ::-1]
                    # The original upper platform fit must independently
                    # agree. A lower wall or an abrupt height jump stops it.
                    rise = model["top"][rows] - foot
                    if (
                        np.max(abs(foot - model["bottom"][rows])) > 1.15
                        or rise.min() < -0.12
                        or np.ptp(rise) > 1.25
                    ):
                        break
                    f["bottom"][rows] = np.minimum(foot, f["top"][rows] - 0.12)
                    f["deckUnknown"][rows] = f["deckReturn"][rows] = True
                    break
                distance += length[j]
                # No station can be farther than the one-sided 18 m
                # continuation distance from the nearer of the two anchors.
                if distance > 36.0 or length[j] < 1e-6 or f["deckAnchor"][j]:
                    break
                gap.append((j, n))
                a, at = j, 1 - n


def _shadows(plan, model, eligible, tag, owners, side, f, clear_drop, building):
    """Interpolate only the foot across a short absence of survey evidence.

    Both ends must be seated on the same side of the same mapped road.
    A measured drop, branch, building, or change of level interrupts the
    trace. Never turn a missing strip of observations into a wider slab.
    """
    edge = plan["edge"]
    taken = f["deckAnchor"]
    direct = taken.copy()
    joins = {}
    for i, e in enumerate(edge):
        for end, node in enumerate(e):
            joins.setdefault(node, []).append((i, end))
    xy = f["xy"]
    d = xy[:, 1] - xy[:, 0]
    length = np.linalg.norm(d, axis=1)
    direction = d / np.maximum(1e-9, length[:, None])
    for start in np.flatnonzero(direct):
        for end in (0, 1):
            a = start
            at = end
            u = (2 * end - 1) * direction[start]
            across = side[start] * (2 * end - 1)
            gap = []
            distance = 0.0
            aligned = True
            while True:
                pair = joins[edge[a, at]]
                if len(pair) != 2:
                    break
                j, n = pair[0] if pair[1] == (a, at) else pair[1]
                sign = 1 - 2 * n
                aligned = (
                    aligned
                    and not building[j]
                    and ((direction[j] @ u) * sign >= np.cos(np.deg2rad(20)))
                )
                # A short transverse return or an occluded piece is still
                # part of the same dimensioned barrier. Keep the rise under
                # its fitted crest, without claiming a deck or adding a plate.
                if not aligned and (
                    plan["way"][j] != plan["way"][start]
                    or not np.isfinite(tag[start])
                    or tag[j] != tag[start]
                ):
                    break
                if direct[j]:
                    if (
                        not gap
                        or not aligned
                        or distance > 8.0
                        or any(clear_drop[jj] for jj, _ in gap)
                        or j <= start
                        or owners[j] != owners[start]
                        or side[j] * sign != across
                    ):
                        break
                    b0 = f["bottom"][start, end]
                    b1 = f["bottom"][j, n]
                    if abs(b0 - b1) > 0.2 + 0.12 * distance:
                        break
                    group = [start, *[k for k, _ in gap], j]
                    h = tag[group]
                    if np.isfinite(h).any() and (
                        not np.isfinite(h).all() or np.ptp(h) > 0.05
                    ):
                        break
                    s = 0.0
                    path = []
                    for k, reverse in gap:
                        t = np.array([s, s + length[k]]) / distance
                        foot = b0 + (b1 - b0) * t
                        if reverse:
                            foot = foot[::-1]
                        rise = h[0] if np.isfinite(h[0]) else model["top"][k] - foot
                        if (
                            np.min(rise) < 0.12
                            or abs(model["topmid"][k] - (foot + rise).mean()) > 3
                        ):
                            break
                        path.append((k, foot, foot + rise))
                        s += length[k]
                    if len(path) == len(gap):
                        for k, foot, top in path:
                            f["bottom"][k] = foot
                            f["top"][k] = top
                            f["deckAnchor"][k] = f["deckInferred"][k] = True
                            f["taggedRise"][k] = np.isfinite(tag[k])
                    break
                if not eligible[j] or taken[j] or length[j] < 1e-6:
                    break
                distance += length[j]
                # No support here need not mean support at ground level.
                # Keep the upstream crest estimate for a short aligned tail
                # and label the missing host explicitly, even if one side is
                # open. This decision must never create a deck or a skirt.
                if (
                    distance > 18.0
                    or abs(model["topmid"][a] - model["topmid"][j]) > 1.25
                    or abs(model["topmid"][start] - model["topmid"][j])
                    > 1.5 + 0.2 * distance
                ):
                    break
                f["deckUnknown"][j] = True
                gap.append((j, n))
                a, at = j, 1 - n
    allowed = eligible & ~np.isfinite(tag) & ~building & ~clear_drop
    _turns(plan, model, f, joins, allowed, direction, length, direct)


def building_index():
    from field import home, read

    parts = read(home / "graphs/context.json")["buildings"]
    return sh.STRtree([sh.Polygon(p[0], p[1:]) for _, pieces in parts for p in pieces])


def obstructed(f, i, signed, footprints):
    """Test the entire width and length of a proposed plate, including its lip."""
    blocked = np.zeros(len(i), bool)
    j = np.flatnonzero(abs(signed) > f["width"][i] * 0.5)
    if footprints is None or not len(j):
        return blocked
    xy = f["xy"][i[j]]
    v = xy[:, 1] - xy[:, 0]
    left = np.column_stack([-v[:, 1], v[:, 0]]) / np.linalg.norm(v, axis=1)[:, None]
    toward = left * np.sign(signed[j])[:, None]
    a = xy + toward[:, None] * (abs(signed[j]) + 0.1)[:, None, None]
    b = xy - toward[:, None] * (0.5 * f["width"][i[j]] + 0.025)[:, None, None]
    plate = sh.polygons(np.concatenate([a, b[:, ::-1]], axis=1))
    rows, _ = footprints.query(plate, predicate="intersects")
    blocked[j[rows]] = True
    return blocked


def lateral_support(f, i, z, signed, sample):
    """Check both halves of a proposed shoulder using the observed flight."""
    delta = f["xy"][i, 1] - f["xy"][i, 0]
    tangent = delta / np.linalg.norm(delta, axis=1)[:, None]
    left = np.stack([-tangent[:, 1], tangent[:, 0]], axis=1)
    pos = f["xy"][i].mean(1)
    # Require an observed shoulder in each half of an overhang. A wall near
    # the edge can sit on the reconstructed slab directly. A roof between
    # the line and deck is contradictory evidence for an extension.
    fractions = (np.arange(8) + 0.5) / 8
    # Exclude the barrier's own crest. For small discrepancies in mapped
    # width, sample the roadway itself just inboard of the wall.
    start = f["width"][i] * 0.5 + 0.28
    end = np.maximum(abs(signed), start + 0.6)
    probe = start[:, None] + (end - start)[:, None] * fractions
    q = (
        pos[:, None]
        + left[:, None] * np.sign(signed)[:, None, None] * probe[:, :, None]
    )
    h = sample(i, q)
    if h.shape != q.shape[:2]:
        raise ValueError("Missing cross-deck samples")
    near = abs(h - z[:, None]) < 1.0 + 0.06 * abs(signed[:, None])
    support = (near.sum(1) >= 5) & (near[:, :4].sum(1) >= 2) & (near[:, 4:].sum(1) >= 2)
    drops = (h < z[:, None] - 1.5).sum(1) >= 4
    return support, drops


def survey_sampler(plan, f):
    """Return the cross-section reader shared by fitting and player placement."""
    from field import home, order, origin
    from swaths import basis, scan

    def sample(i, q):
        out = np.full(q.shape[:2], np.nan)
        tiles = plan["tile"][i]
        _, t, n = basis(f["xy"][i].reshape(-1, 4))
        c = q.mean(1)
        lateral = ((q - c[:, None]) * n[:, None]).sum(2)
        for k in np.unique(tiles):
            m = tiles == k
            block = order[k]
            with np.load(home / "observations" / block / "points.npz") as hits:
                stations = np.column_stack((c[m] - origin(block), t[m]))
                data = scan(hits["points"], hits["index"], stations)
            out[m] = strip_height(data, lateral[m])
        return out

    return sample


def _corridors(
    plan, f, tag, retaining, buildings, reach, slabs, widths, owners, footprints, sample
):
    """Check a low crossing between two directly observed roadside barriers.

    Following the same road requires three independent conditions. The
    mapped dimension continues on a simple chain, the same deck spans
    every station on the same side, and returns support the shoulder
    along the entire chain. Do not extrapolate from an open end.
    """
    direct = f["deckAnchor"] & ~f["deckInferred"]
    edge = plan["edge"]
    delta = np.diff(f["xy"], axis=1)[:, 0]
    length = np.linalg.norm(delta, axis=1)
    tangent = delta / np.maximum(length[:, None], 1.0e-9)
    available = f["active"] & ~retaining & np.isfinite(tag) & (length > 1.0e-6)
    links = {}
    for j, e in enumerate(edge):
        for end, key in enumerate(e):
            links.setdefault(key, []).append((j, end))
    checks = []
    for a in np.flatnonzero(direct & available):
        for end in [0, 1]:
            j, at = a, end
            current = 2 * end - 1
            axis = tangent[a] * current
            d0 = f["deckOffset"][a] * current
            gap = []
            distance = 0.0
            while len(links[edge[j, at]]) == 2:
                pair = links[edge[j, at]]
                j, n = pair[0] if pair[1] == (j, at) else pair[1]
                sign = 1 - 2 * n
                if (
                    not available[j]
                    or tag[j] != tag[a]
                    or (axis @ tangent[j]) * sign < np.cos(np.deg2rad(20))
                ):
                    break
                if direct[j]:
                    if not gap or j <= a or f["deckOwner"][j] != f["deckOwner"][a]:
                        break
                    d1 = f["deckOffset"][j] * sign
                    if d0 * d1 <= 0 or abs(d1 - d0) > 1.0:
                        break
                    z0 = f["bottom"][a, end]
                    z1 = f["bottom"][j, n]
                    if abs(z0 - z1) > 0.2 + 0.12 * distance:
                        break
                    rows, orient = np.asarray(gap).T
                    if f["elevated"][rows].all():
                        break
                    t = np.r_[0.0, np.cumsum(length[rows])] / distance
                    z = z0 + t * (z1 - z0)
                    foot = np.column_stack([z[:-1], z[1:]])
                    foot[orient < 0] = foot[orient < 0, ::-1]
                    lateral = (d0 + 0.5 * (t[:-1] + t[1:]) * (d1 - d0)) * orient
                    checks.append(
                        (rows, foot, lateral, np.full(len(rows), f["deckOwner"][a]))
                    )
                    break
                if buildings[j, 15:22].any():
                    break
                distance += length[j]
                if distance > 36.0:
                    break
                gap.append((j, sign))
                at = 1 - n
    if not checks:
        return
    rows, foot, d, owner = (np.concatenate(col) for col in zip(*checks, strict=True))
    if len(np.unique(rows)) != len(rows):
        raise ValueError("Overlapping road continuation")
    z = foot.mean(1)
    ix, h, _, off, _, road, _, _ = _matches(
        f["xy"][rows].mean(1),
        tangent[rows],
        z + tag[rows],
        tag[rows],
        slabs,
        widths,
        reach,
        owners,
    )
    good = (
        (owners[road] == owner[ix])
        & (abs(h - z[ix]) <= 2.0)
        & (abs(off - d[ix]) <= 1.0)
        & (off * d[ix] >= 0)
    )
    found = np.zeros(len(rows), bool)
    found[ix[good]] = True
    surface, drops = lateral_support(f, rows, z, d, sample)
    keep = found & surface & ~drops & ~obstructed(f, rows, d, footprints)
    f["elevated"] = f["elevated"].copy()
    start = 0
    for ids, levels, offset, hosts in checks:
        passed = keep[start : start + len(ids)].all()
        start += len(ids)
        if not passed:
            continue
        f["bottom"][ids] = levels
        f["top"][ids] = levels + tag[ids, None]
        f["deckAnchor"][ids] = f["deckRecovered"][ids] = True
        f["elevated"][ids] = f["taggedRise"][ids] = True
        f["deckInferred"][ids] = f["deckUnknown"][ids] = False
        f["deckOwner"][ids] = hosts
        f["deckOffset"][ids] = offset


def anchor(
    plan,
    model,
    retaining,
    tag,
    slabs,
    widths,
    sample,
    buildings,
    reach=9.0,
    owners=None,
    footprints=None,
    bends=True,
):
    """Return a new model. Leave unsupported cases in the original fit."""
    f = dict(model)
    selected = f["deckAnchor"] = np.zeros(len(f["xy"]), bool)
    f["deckUnknown"] = np.zeros(len(selected), bool)
    f["deckReturn"] = np.zeros(len(selected), bool)
    f["deckInferred"] = np.zeros(len(selected), bool)
    f["deckOffset"] = np.zeros(len(selected))
    f["deckJoint"] = np.zeros(len(selected), bool)
    f["deckRecovered"] = np.zeros(len(selected), bool)
    f["deckOwner"] = np.full(len(selected), -1, dtype=np.int64)
    f["joinDeckEdges"] = np.full(len(selected), bends, bool)
    f["taggedRise"] = np.zeros(len(selected), bool)
    candidates = np.flatnonzero(f["active"] & f["elevated"] & ~retaining)
    if not len(candidates) or not len(slabs):
        return f
    v = f["xy"][candidates]
    delta = v[:, 1] - v[:, 0]
    unit = delta / np.linalg.norm(delta, axis=1)[:, None]
    pos = v.mean(1)
    rows, z, grade, signed, score, road, direction, joint = _matches(
        pos,
        unit,
        f["topmid"][candidates],
        tag[candidates],
        slabs,
        widths,
        reach,
        owners if bends else None,
    )
    if not len(rows):
        return f
    i = candidates[rows]
    # A nominal road can include an unmeasured gap. Even inside its
    # footprint look inboard, away from the wall's own high returns.
    probe = np.where(signed == 0, np.where(direction < 0, -0.01, 0.01), signed)
    support, drops = lateral_support(f, i, z, probe, sample)
    close = abs(signed) <= 0.5 * f["width"][i]
    behind = buildings[i, 15:22].any(1)
    # Stored survey offsets run towards the right, lateral offsets left.
    toward = -(np.arange(-18, 19) * 0.25)[None, :] * np.sign(signed)[:, None]
    behind |= (
        buildings[i]
        & (toward >= 0.0)
        & (toward <= abs(signed[:, None]) + 0.1)
        & ~close[:, None]
    ).any(1)
    behind |= obstructed(f, i, signed, footprints)
    available = support & ~behind
    # Between two carriageways, the closest deck might sit across an
    # actual opening. Inspect both before giving this station one owner.
    order = np.lexsort((road, score, ~available, i))
    _, first = np.unique(i[order], return_index=True)
    keep = order[first]
    host = np.full(len(selected), -1, dtype=np.int64)
    side = np.zeros(len(selected), np.int8)
    if owners is None:
        owners = np.arange(len(slabs))
    host[i[keep]] = owners[road[keep]]
    side[i[keep]] = direction[keep]
    eligible = f["active"] & f["elevated"] & ~retaining
    clear_drop = np.zeros(len(selected), bool)
    clear_drop[i[keep]] = drops[keep]
    rows, i, z, grade, signed, available = (
        v[keep] for v in (rows, i, z, grade, signed, available)
    )
    ends = z[:, None] + grade[:, None] * np.linalg.norm(delta[rows], axis=1)[
        :, None
    ] * np.array([-0.5, 0.5])
    labels, take = _runs(plan, i, ends, available, host[i])
    if not take.any():
        return f
    i = i[take]
    labels = labels[take]
    selected[i] = True
    f["deckOffset"][i] = signed[take]
    f["deckOwner"][i] = host[i]
    f["deckJoint"][i] = joint[keep][take]
    # Match the road grade along the wall and join at shared nodes of
    # this same supporting level. Never average across stacked strata.
    nodes = plan["edge"][i]
    group = nodes.astype(np.int64) + labels[:, None] * (int(nodes.max()) + 1)
    b = _joint(ends[take], group)
    mapped = np.isfinite(tag[i])
    if (tag[i][mapped] <= 0).any():
        raise ValueError("Non-positive mapped wall height")
    f["taggedRise"][i] = mapped
    # In absence of a dimension retain a measured crest above its host.
    # A submerged sample takes the median rise from its own connected run.
    rise = f["top"][i] - b
    need = (rise < 0.12) & ~mapped[:, None]
    for k in np.unique(labels[need.any(1)]):
        in_run = labels == k
        good = rise[in_run & ~mapped]
        good = good[good >= 0.12]
        if not len(good):
            selected[i[in_run & ~mapped]] = False
        else:
            rise[in_run] = np.where(need[in_run], np.median(good), rise[in_run])
    keep = selected[i]
    f["deckOwner"][~selected] = -1
    f["deckJoint"][~selected] = False
    f["deckOffset"][~selected] = 0.0
    top = b + np.where(mapped[:, None], tag[i, None], rise)
    for name, values in [("bottom", b), ("top", top)]:
        f[name] = model[name].copy()
        f[name][i[keep]] = values[keep]
    _shadows(
        plan,
        model,
        eligible,
        tag,
        host,
        side,
        f,
        clear_drop,
        buildings[:, 15:22].any(1),
    )
    if bends:
        _corridors(
            plan,
            f,
            tag,
            retaining,
            buildings,
            reach,
            slabs,
            widths,
            owners,
            footprints,
            sample,
        )
    f["deckUnknown"] &= ~selected
    sized = f["deckUnknown"] & np.isfinite(tag)
    f["bottom"][sized] = f["top"][sized] - tag[sized, None]
    f["taggedRise"][sized] = True
    f["base"] = f["bottom"].mean(1)
    f["topmid"] = f["top"].mean(1)
    return f


def edges(plan, f):
    """A thin horizontal continuation only where the slab misses the wall."""
    offset = f["deckOffset"]
    j = np.flatnonzero(f["deckAnchor"] & (abs(offset) > 0.5 * f["width"]))
    xy = f["xy"][j]
    u = xy[:, 1] - xy[:, 0]
    length = np.linalg.norm(u, axis=1)
    n = np.column_stack([-u[:, 1], u[:, 0]]) / length[:, None]
    side = (offset[j] < 0).astype(int)
    facing = np.sign(offset[j])[:, None] * n
    width = abs(offset[j]) + 0.1
    outer = f["width"][j] * 0.5 + 0.025
    indices = np.arange(len(j))
    p = np.empty((len(j), 2, 2, 2))
    p[indices, :, side] = xy + facing[:, None] * width[:, None, None]
    p[indices, :, 1 - side] = xy - facing[:, None] * outer[:, None, None]
    top = f["bottom"][j]
    return {
        "plan": p,
        "top": top,
        "bottom": top - 0.36,
        "station": j,
        "side": side,
        "way": plan["way"][j],
        "width": width + outer,
    }


def strip_height(profiles, lateral):
    """Median of observed ten-centimetre bins. Never use a cable as the deck."""
    columns = 45 + np.rint(lateral * 10).astype(int)
    if (columns < 0).any() or (columns > 90).any():
        raise ValueError("Probe exceeds the measured cross section")
    idx = columns[:, :, None] + np.arange(-2, 3)
    valid = (idx >= 0) & (idx <= 90)
    q = profiles[np.arange(len(profiles))[:, None, None], idx.clip(0, 90)]
    valid &= q[:, :, :, 0] > 0
    h = np.ma.array(q[:, :, :, 4] * 0.01 + 30.0, mask=~valid)
    return np.ma.median(h, axis=2).filled(np.nan)


def mapped_height(plan):
    from field import ledger

    wall = ledger("walls")
    heights = np.asarray(
        [wall[k].get("height_m", np.nan) for k in plan["members"]], float
    )
    tag = heights[plan["way"]]
    if np.isinf(tag).any() or (tag <= 0.0).any():
        raise ValueError("Expected positive finite mapped dimensions")
    return tag


def from_context(plan, survey, f, *, bends=False):
    """Read only the modeled road prisms, map dimensions and first-return surface."""
    from context_scene import folder as objects
    from field import order, read
    from surface import readz

    tag = mapped_height(plan)
    parts = []
    owners = []
    road_index = {}
    for tile in order:
        records = read(objects / (tile + ".json"))
        start = 0
        if not any(r["kind"] == "deck" and r["n"] for r in records):
            continue
        raw = readz(objects / (tile + ".zst"))["tri"]
        for row in records:
            t = raw[start : start + row["n"]]
            start += row["n"]
            if row["kind"] != "deck" or not len(t) or row["source"] == "prior":
                continue
            # Both cap diagonals have the same four oriented side faces.
            # Their upper corners in order are near right, far right,
            # far left and near left.
            q = np.roll(t.reshape(-1, 12, 3, 3)[:, 4:8, 2], 1, axis=1)
            parts.append(q)
            owners.extend([road_index.setdefault(row["key"], len(road_index))] * len(q))
        if start != len(raw):
            raise ValueError("Surveyed deck inventory mismatch")
    deck = np.concatenate(parts) if parts else np.empty((0, 4, 3))
    line = 0.5 * (deck[:, [0, 1]] + deck[:, [3, 2]])
    widths = np.linalg.norm(deck[:, 0, :2] - deck[:, 3, :2], axis=1)

    sample = survey_sampler(plan, f)
    return anchor(
        plan,
        f,
        survey["retaining"],
        tag,
        line,
        widths,
        sample,
        survey["building"],
        owners=np.asarray(owners, dtype=int),
        bends=bends,
        footprints=building_index(),
    )


def share_edges(plan, model, plate, footprints, on_cap=None):
    """Join verified strips through a gentle curve without fusing levels or crossing gaps.

    A change of owner, fork, obstruction or fold leaves two separate end faces.
    Only the plate corners move. Never alter the fitted wall or bridge grade.
    """
    src = plate["station"]
    old = plate["plan"]
    shared = np.zeros((len(src), 2), bool)
    if not len(src):
        return shared
    edges = plan["edge"]
    count = np.bincount(edges.ravel())
    nodes = edges[src].ravel()
    order = np.argsort(nodes, kind="stable")
    pairs = np.flatnonzero(np.diff(nodes[order]) == 0)
    pairs = pairs[count[nodes[order[pairs]]] == 2]
    if not len(pairs):
        return shared
    a, ea = divmod(order[pairs], 2)
    b, eb = divmod(order[pairs + 1], 2)
    ia, ib = src[a], src[b]
    side = plate["side"]
    z = plate["top"]
    axis = model["xy"]
    owner = model["deckOwner"]
    d = axis[src, 1] - axis[src, 0]
    length = np.linalg.norm(d, axis=1)
    toward = (
        np.column_stack([-d[:, 1], d[:, 0]]) * ((1.0 - 2.0 * side) / length)[:, None]
    )
    good = (
        (ia != ib)
        & (owner[ia] == owner[ib])
        & (owner[ia] >= 0)
        & (np.linalg.norm(axis[ia, ea] - axis[ib, eb], axis=1) < 1.0e-5)
        & (abs(z[a, ea] - z[b, eb]) < 1.0e-6)
        & ((toward[a] * toward[b]).sum(1) >= np.cos(np.deg2rad(20)))
    )
    # Partner corners may be stored in reverse order on opposite ways.
    target = (old[a, ea, side[a]] + old[b, eb, side[b]]) * 0.5
    back = (old[a, ea, 1 - side[a]] + old[b, eb, 1 - side[b]]) * 0.5
    if on_cap is not None:
        good &= on_cap(target, z[a, ea])
    candidate = old.copy()
    for i, j in ((a, ea), (b, eb)):
        inward = old[i, j, side[i]]
        edge = old[i, j, 1 - side[i]]
        move = np.maximum(
            np.linalg.norm(target - inward, axis=1), np.linalg.norm(back - edge, axis=1)
        )
        extra = ((target - inward) * toward[i]).sum(1)
        # Keep the join within one vertex neighborhood and the observed
        # footprint plus the ten-centimetre overlap already at the cap.
        good &= (move <= 0.41 * length[i]) & (extra <= 0.1)
        candidate[i, j, side[i]] = target
        candidate[i, j, 1 - side[i]] = back
    # Check the union of old and new possible corners, including the case
    # where only the other end of a plate can be joined.
    if footprints is not None:
        hull = sh.convex_hull(
            sh.multipoints(
                np.concatenate([old, candidate], axis=1).reshape(len(src), 8, 2)
            )
        )
        blocked = np.zeros(len(src), bool)
        blocked[footprints.query(hull, predicate="intersects")[0]] = True
        good &= ~(blocked[a] | blocked[b])
    # A thin taper may still invert at a sharp change of width.
    while True:
        new = old.copy()
        for i, j in ((a[good], ea[good]), (b[good], eb[good])):
            new[i, j] = candidate[i, j]
        ring = new[:, [0, 1, 1, 0], [1, 1, 0, 0]]
        u = np.roll(ring, -1, axis=1) - ring
        v = np.roll(u, -1, axis=1)
        bad = ((u[:, :, 0] * v[:, :, 1] - u[:, :, 1] * v[:, :, 0]) <= 1.0e-9).any(1)
        reject = good & (bad[a] | bad[b])
        if not reject.any():
            break
        good[reject] = False
    old[:] = new
    shared[a[good], ea[good]] = True
    shared[b[good], eb[good]] = True
    return shared
