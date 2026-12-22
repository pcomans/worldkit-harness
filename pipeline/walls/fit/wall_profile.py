"""Resolve the upper bank of a mapped retaining wall before extending a footing."""

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def connected(n, pairs, keep):
    left, right = pairs[keep].T
    graph = coo_matrix((np.ones(len(left)), (left, right)), shape=(n, n))
    return connected_components(graph, directed=False, return_labels=True)[1]


def shoulder_samples(profiles, pulses=None):
    """Both sides, 0.4 to 1.8 m away from a 10 cm sampled wall axis.

    Require at least two returns in a column. For sparse profiles this is
    an abstention. The classification bits and all source heights are unused.
    """
    band = 45 + np.array([-1, 1])[:, None] * np.arange(4, 19)
    q = profiles[:, band, :]
    z = np.where(
        q[:, :, :, 0, None] >= 2, 30.0 + q[:, :, :, 3:6].astype("f") * 0.01, np.nan
    )
    result = {"shoulder": z}
    center = profiles[:, 43:48]
    result["floorAcross"] = np.where(
        center[:, :, 0] >= 5, 30.0 + center[:, :, 3].astype("f") * 0.01, np.nan
    )
    result["highAcross"] = np.where(
        center[:, :, 0] >= 5, 30.0 + center[:, :, 5].astype("f") * 0.01, np.nan
    )
    if pulses is not None:
        if (
            pulses.shape != (*profiles.shape[:2], 3)
            or (pulses[:, :, 0] + pulses[:, :, 2] > profiles[:, :, 0]).any()
            or (pulses[:, :, [0, 2]] < 0).any()
        ):
            raise ValueError("Invalid pulse profile")
        x = pulses[:, band, :]
        result["multiFlank"] = np.stack(
            [q[:, :, :, 0] - x[:, :, :, 2], x[:, :, :, 0], 30.0 + x[:, :, :, 1] * 0.01],
            axis=3,
        ).astype("f")
    return result


def inside_swath(raw, left, right, continuous):
    """Require a full axial first-hit window within one straight high run."""
    # swaths.scan pools returns for 72 cm in either direction. The
    # low part of a mixed return histogram near a wall end can therefore
    # come entirely from beyond it. Check both ends of the sample. Use
    # actual trace coordinates because a graph link can span a small gap.
    xy = raw.reshape(-1, 2)
    vec = xy - raw.reshape(-1, 2, 2)[:, ::-1].reshape(-1, 2)
    length = np.linalg.norm(vec, axis=1)
    axis = vec / np.maximum(length[:, None], 1e-9)
    l, r = left[continuous], right[continuous]
    aligned = np.linalg.norm(xy[l] - xy[r], axis=1) < 1e-4
    aligned &= np.linalg.norm(axis[l] + axis[r], axis=1) < 1e-4
    safe = length * 0.5 >= 0.721
    for a, b in [(l[aligned], r[aligned]), (r[aligned], l[aligned])]:
        safe[a] |= length[a] * 0.5 + length[b] >= 0.721
    return safe.reshape(-1, 2).all(1)


def covering_layer(
    p,
    s,
    a,
    b,
    pairs,
    host=None,
    *,
    plane=0.25,
    spread=0.55,
    span=0.95,
    through=False,
    clearance=2.0,
):
    """Evidence for an occluder rather than a tall, genuine bank.

    First hits crossing the line at nearly the same level can belong to an
    unrelated level. A diffuse high patch can also hide the ground. A large
    vertical difference alone cannot disqualify a wall. Treat a neighboring
    building, measured deck or clear high-side contact as a competing owner.
    """
    if not (plane > 0 and span > 0 and spread > 0):
        raise ValueError("Invalid occlusion test")
    h = b["centroid"]
    ret = s["retaining"]
    high = a["ground"].max(1)
    low, z, top = np.moveaxis(a["shoulder"], -1, 0)
    if low.shape != (len(h), 2, 15):
        raise ValueError("Missing flank profiles")
    width = top - low
    near = (abs(z - h[:, None, None]) <= plane) & (width <= 0.2)
    regular = (
        (abs(np.diff(z, axis=2)) < 0.15)
        & (width[:, :, 1:] < 0.18)
        & (width[:, :, :-1] < 0.18)
    )
    sheets = (near[:, :, 1:] & near[:, :, :-1] & regular).sum(2)
    crossing = (sheets.min(1) >= 3) & (near.sum(2).min(1) >= 6)
    clutter = (width > spread) & (top > high[:, None, None] + 1.5)
    diffuse = (clutter.sum(2).min(1) >= 7) & (regular.sum(2).max(1) <= 4)
    protected = s["building"][:, 15:22].any(1)
    if host is None:
        protected |= s["span"].any(1)
    else:
        if host.shape != h.shape or host.dtype != bool:
            raise ValueError("Missing support ownership")
        protected |= host
    l, r = pairs.T
    i, j = l // 2, r // 2
    length = p["length"]
    active = a["active"]
    joint = (
        active[i]
        & active[j]
        & (ret[i] == ret[j])
        & (p["degree"][p["edge"].ravel()[l]] == 2)
    )

    # A high patch may be level or vary rapidly. Group the two cases by
    # their own evidence, so one broad crossing cannot veto the next bank.
    def supported(mask, together):
        keep = joint & together & mask[i] & mask[j]
        cc = connected(len(h), np.column_stack([i, j]), keep)
        weights = np.bincount(cc, weights=length * mask)
        return mask & (weights[cc] >= span)

    free = active & ~protected
    flat = supported(free & crossing, abs(h[i] - h[j]) < 0.55)
    # A high-variance cloud alone is inconclusive away from a mapped bank.
    canopy = supported(free & diffuse & ret, (abs(high[i] - high[j]) < 0.85))
    # A single sparse cross section can split a continuous obstruction.
    # Require two *different* confirmed neighbors at the same level,
    # some clutter on each side, and no coherent high shoulder here.
    # Never grow recursively, through a branch, or into an actual gap.
    neighbors = np.full(2 * len(h), -1, dtype=int)
    agree = (
        joint & (i != j) & (abs(h[i] - h[j]) <= 0.55) & (abs(high[i] - high[j]) < 0.85)
    )
    neighbors[l[agree & canopy[j]]] = j[agree & canopy[j]]
    neighbors[r[agree & canopy[i]]] = i[agree & canopy[i]]
    left, right = neighbors.reshape(-1, 2).T
    canopy |= (
        free
        & ret
        & (left >= 0)
        & (right >= 0)
        & (left != right)
        & (clutter.sum(2).min(1) >= 3)
        & (sheets.max(1) < 3)
        & (regular.sum(2).max(1) <= 4)
    )
    unbacked = canopy.copy()
    if through:
        # A short retaining crest can be real if there is a high terrace
        # on just one side. Share that evidence along the entire high run,
        # including across map way ends. Do not use the absolute elevation.
        rise = h - high
        raised = free & ret & (rise > clearance)
        links = joint & raised[i] & raised[j] & (abs(h[i] - h[j]) <= 1.6)
        component = connected(len(h), np.column_stack([i, j]), links)
        extent = np.bincount(component, weights=length * raised)[component]
        # A low parapet can sit above the actual surface. Allow the same
        # vertical separation as a measured bank contact in upper_bank.
        bank = abs(z - h[:, None, None]) <= 1.0
        backing = (regular & bank[:, :, 1:] & bank[:, :, :-1]).sum(2).max(1) >= 3
        # An elevated terrace can carry a parapet taller than a metre.
        # Require the proposed cap to agree with the measured lid and
        # a coherent neighboring surface at the measured deck level.
        deck = a["deck"]
        aligned = abs(z - deck[:, None, None]) <= 0.18
        contact = regular & aligned[:, :, 1:] & aligned[:, :, :-1]
        backing |= (
            (a["deckconf"] > 0)
            & (abs(a["lid"] - h) < 0.30)
            & (h - deck > 0.12)
            & (h - deck <= 3.2)
            & (contact.sum(2).max(1) >= 3)
        )
        supported_run = np.bincount(component, weights=backing)[component] > 0
        minimum = np.full(len(h), np.inf)
        np.minimum.at(minimum, component[raised], rise[raised])
        narrow = raised & ~supported_run & (minimum[component] > extent)
        # The grouping stops at a branch. That stop is no evidence
        # that the high run ends, so preserve the entire fragment.
        branch = (p["degree"][p["edge"]] > 2).any(1)
        narrow &= np.bincount(component, weights=branch)[component] == 0
        # An entire short structure can be high. To identify a local
        # interruption, require an observed lower run at least as long
        # on one side of the break. Stay on this unbranched grade.
        contact = (abs(a["ground"] - h[:, None]) <= 1.0) & (a["rawUse"] > 0)
        measured = b["hit"] & ~b.get("occluded", np.zeros_like(ret))
        lower = free & ret & measured & (abs(rise) <= 1.0) & contact.any(1)
        compatible = joint & (abs(high[i] - high[j]) < 0.85)
        stable = compatible & lower[i] & lower[j] & (abs(h[i] - h[j]) <= 0.55)
        runs = connected(len(h), np.column_stack([i, j]), stable)
        distance = np.bincount(runs, weights=length * lower)[runs]
        adjacent = np.zeros(len(h))
        for u, v in [(i, j), (j, i)]:
            match = compatible & narrow[u] & lower[v] & (h[u] - h[v] > clearance)
            np.maximum.at(adjacent, component[u[match]], distance[v[match]])
        corroborated = adjacent[component] >= extent
        # A lower band may be visible even under the high return.
        # Test the low quantile across the mapped line itself. Keep
        # a solid narrow ledge if any section lacks that evidence.
        ground = a["ground"]
        base = ground.min(1)
        observed = ((ground == base[:, None]) & (a["rawUse"] > 0)).any(1)
        near = abs(a["floorAcross"] - base[:, None]) <= 0.25
        # A shifted high mode may belong to a solid wall beside
        # the mapped line. Its own 10 cm bin must lie inside the
        # tested band and also contain the lower return.
        aligned = measured & (abs(b["peak"][:, 3]) < 0.25)
        # A thin solid centered on a bin boundary can leave
        # low returns in every bin. Require the upper layer
        # itself to cross the strip, at the candidate level.
        upper = a["highAcross"]
        broad = (upper > high[:, None] + clearance) & (abs(upper - h[:, None]) <= 1.0)
        strip = observed & (near & broad).all(1) & aligned
        coherent = np.bincount(component, weights=~strip) == 0
        interior = inside_swath(p["raw"], l, r, links)
        coherent &= np.bincount(component, weights=interior) > 0
        steps = links & (abs(base[i] - base[j]) > 0.55)
        coherent[component[i[steps]]] = False
        joined = np.zeros_like(coherent)
        for u, v in [(i, j), (j, i)]:
            match = (
                compatible
                & narrow[u]
                & free[v]
                & ret[v]
                & measured[v]
                & contact.any(1)[v]
                & (abs(h[v] - base[u]) <= 0.55)
                & (abs(base[v] - base[u]) <= 0.55)
                & (h[u] - h[v] > clearance)
            )
            joined[component[u[match]]] = True
        corroborated |= (coherent & joined)[component]
        narrow &= corroborated
        unbacked |= narrow
    return flat, unbacked


def upper_bank(
    p,
    s,
    a,
    b,
    peaks,
    pairs,
    *,
    clearance=2.0,
    join=0.55,
    near_span=True,
    adjacent=True,
    layers=None,
):
    """A high return can be the bank behind a wall or an unrelated obstruction.

    Carry support only within a continuous crest on the same mapped
    structure. A true tall bank can be arbitrarily high above the lower
    side. Treat an unsupported upper return as an occluder and revisit
    the competing lower modes before falling back to a nominal profile.
    """
    h = b["centroid"]
    high = a["ground"].max(1)
    low = a["ground"].min(1)
    retaining = s["retaining"] & a["active"]
    i, j = pairs.T
    continuous = abs(b["h"].ravel()[i] - b["h"].ravel()[j]) <= join
    i, j = i // 2, j // 2
    continuous &= retaining[i] & retaining[j]
    component = connected(len(h), np.column_stack([i, j]), continuous)
    seed = (abs(h - high) <= 1.0) & (a["rawUse"].max(1) > 0.0)
    if layers is not None:
        flat, cloud = covering_layer(p, s, a, b, pairs, clearance=clearance, **layers)
    if near_span:
        # Only a plausible host may protect the whole connected bank.
        # A mapped crossing can be well above the surface being modeled.
        host = None if layers is None else layers.get("host")
        seed |= s["span"][:, 10:27].any(1) if host is None else host
    if adjacent:
        seed |= s["building"][:, 16:21].any(1)
    reached = np.bincount(component, weights=retaining & seed)[component] > 0
    reject = retaining & ~reached & (h > high + clearance)
    if layers is not None:
        reject = (h > high + clearance) & (
            (retaining & ~reached & (cloud | flat)) | (~s["retaining"] & flat)
        )
    out = dict(b, overhead=reject)
    if not reject.any():
        return out
    for k in ("quality", "peak", "h", "hit", "centroid", "tag", "screen", "occluded"):
        if k in b:
            out[k] = b[k].copy()
    rows = np.flatnonzero(reject)
    candidates = peaks[rows]
    z = candidates[:, :, 0]
    rise = z - high[rows, None]
    offset = abs(candidates[:, :, 3])
    # Lower surface modes may run into the bank. A broad top alone
    # cannot distinguish a buried retaining edge from a raised terrace.
    valid = (
        (z > low[rows, None] + 0.10)
        & (rise >= -0.22)
        & (rise <= clearance)
        & (offset <= 0.52)
        & (candidates[:, :, 10] >= 3)
        & (candidates[:, :, 9] >= 0.32)
    )
    value = (
        np.minimum(candidates[:, :, 9], 1.0)
        + 0.45 * np.minimum(candidates[:, :, 10] / 16, 1.0)
        + np.max(candidates[:, :, 14:16], axis=2)
        - offset
        - 0.35 * abs(rise)
    )
    hit = (valid & np.isfinite(value)).any(1)
    best = np.argmax(np.where(valid & np.isfinite(value), value, -np.inf), axis=1)
    measured, fallback = rows[hit], rows[~hit]
    tag = best[hit]
    chosen = peaks[measured, tag]
    out["hit"][rows] = hit
    out["tag"][measured] = tag
    out["tag"][fallback] = peaks.shape[1]
    out["peak"][measured] = chosen
    out["peak"][fallback] = np.nan
    out["centroid"][measured] = chosen[:, 0]
    fallback_top = (
        a["prior"] if layers is None else physical_top(a["ground"], s["retaining"])
    )
    out["centroid"][fallback] = fallback_top[fallback]
    out["h"][rows] = out["centroid"][rows, None]
    out["quality"][rows] = np.where(hit, 0.50, 0.0)
    out["occluded"] = out.get("occluded", np.zeros(len(h), bool))
    out["occluded"][rows] = ~hit
    if "screen" in out:
        out["screen"][rows] = False
    return out


def ordinary_contacts(p, s, a, b, pairs, *, clearance=3.2):
    high = a["ground"].max(1)
    eligible = (
        a["active"]
        & np.isfinite(high)
        & np.isfinite(b["centroid"])
        & (abs(b["centroid"] - high) <= clearance)
    )
    eligible &= ~s["span"][:, 10:27].any(1)
    eligible &= ~s["building"][:, 16:21].any(1)
    x, y = pairs.T
    i, j = x // 2, y // 2
    join = (
        eligible[i]
        & eligible[j]
        & (i != j)
        & (p["degree"][p["edge"].ravel()[x]] == 2)
        & (s["retaining"][i] == s["retaining"][j])
    )
    return pairs[join]


def resolve(p, s, a, b, peaks, pairs, *, shared=None, **bank):
    out = upper_bank(p, s, a, b, peaks, pairs, **bank)
    if shared is not None:
        out = consensus(p, s, a, out, peaks, pairs, **shared)
    return out


def stitch(y, w, pair, threshold):
    # At a branch, join the complete level only if all its heights are compatible.
    z = y.ravel()
    u, v = pair.T
    close = abs(z[u] - z[v]) <= threshold
    mark = np.zeros(len(z), bool)
    mark[u[~close]] = True
    mark[v[~close]] = True
    # Isolate distinct levels, then resolve transitive agreement in the remaining common corner.
    valid = close & ~(mark[u] | mark[v])
    parents = np.arange(len(z))
    s = u[valid]
    t = v[valid]
    for _ in range(4):
        a = np.minimum(parents[s], parents[t])
        np.minimum.at(parents, s, a)
        np.minimum.at(parents, t, a)
        parents = parents[parents]
    mass = np.repeat(w, 2)
    den = np.bincount(parents, mass, minlength=len(z))
    val = np.bincount(parents, z * mass, minlength=len(z))
    return (val[parents] / den[parents]).reshape(-1, 2)


def modal_band(values, valid, length, tolerance):
    """Find an interval maximizing covered length. Count a station only once.

    Sort equal-width intervals by their beginning. Overlapping intervals
    of a single station contribute just their union in the sweep.
    """
    row, col = np.nonzero(valid)
    z = values[row, col].astype(float)
    order = np.lexsort([z, row])
    row, z = row[order], z[order]
    start = np.r_[True, (row[1:] != row[:-1]) | (np.diff(z) > 2 * tolerance)]
    end = np.r_[start[1:], True]
    lo = z[start] - tolerance
    hi = z[end] + tolerance
    wt = length[row[start]]
    events = np.r_[lo, hi]
    rank = np.argsort(events, kind="stable")
    mass = np.cumsum(np.r_[wt, -wt][rank])
    at = events[rank[mass.argmax()]]
    # Refine using one representative of each supporting station.
    delta = np.where(valid, abs(values - at), np.inf)
    closest = delta.argmin(1)
    sel = delta.min(1) <= tolerance + 1e-6
    centre = np.median(values[np.arange(len(length)), closest][sel])
    err = np.where(valid, abs(values - centre), np.inf).min(1)
    support = err <= tolerance
    return centre, length[support].sum(), np.median(err[support])


def consensus(
    p,
    s,
    a,
    b,
    peaks,
    pairs,
    *,
    tolerance=0.145,
    minimum=0.43,
    span=6.0,
    reach=10.0,
    clearance=0.32,
    offset=0.60,
    maximum=3.2,
):
    """Recover a hidden level cap only where it beats a grade-following surface.

    Count repeated alternative modes even when the local estimator
    preferred a broad lower walkway. Require independent longitudinal
    coverage. Do not propagate across a branch or a supported rival level.
    """
    from scipy.sparse.csgraph import dijkstra

    joint = ordinary_contacts(p, s, a, b, pairs)
    i, j = joint.T // 2
    eligible = ~s["retaining"][i]
    links = np.column_stack([i, j])
    L = p["length"]
    n = len(L)
    component = connected(n, links, eligible)
    size = np.bincount(component, weights=L)
    order = np.argsort(component)
    groups = np.split(order, np.cumsum(np.bincount(component))[:-1])
    high = a["ground"].max(1)
    chosen = np.full(n, np.nan)
    offset_mode = np.zeros(n, bool)
    z = peaks[:, :, 0]
    rise = z - high[:, None]
    valid = (
        (rise >= clearance)
        & (rise <= maximum)
        & (abs(peaks[:, :, 3]) <= offset)
        & (peaks[:, :, 10] >= 4)
        & (peaks[:, :, 9] > 0.28)
        & (peaks[:, :, 14:16].max(2) > 0.42)
    )
    can_vote = valid.any(1)
    amount = np.bincount(component, weights=can_vote * L)
    for k in np.flatnonzero((size >= span) & (amount >= minimum * size)):
        idx = groups[k]
        votes = valid[idx]
        if len(idx) < 4 or s["retaining"][idx[0]] or np.sum(can_vote[idx]) < 4:
            continue
        fixed, relative = [
            modal_band(t[idx], votes, L[idx], tolerance) for t in (z, rise)
        ]
        use_offset = (
            relative[1] - 0.3 * relative[2] * size[k]
            > fixed[1] - 0.3 * fixed[2] * size[k]
        )
        center, mass, _ = relative if use_offset else fixed
        if mass < size[k] * minimum:
            continue
        chosen[idx] = center + (high[idx] if use_offset else 0.0)
        offset_mode[idx] = use_offset

    residual = np.where(valid, abs(z - chosen[:, None]), np.inf)
    accept = np.isfinite(chosen) & (chosen >= high + 0.15) & (chosen <= high + maximum)
    direct = accept & (residual.min(1) <= tolerance)
    # A different measured cap that persists for several metres
    # outweighs the chain consensus there.
    rival = (
        accept
        & ~direct
        & b["hit"]
        & (b["centroid"] >= high + clearance)
        & (abs(b["centroid"] - chosen) > 0.30)
    )
    same = abs(b["centroid"][i] - b["centroid"][j]) < 0.23
    own = connected(n, links, eligible & rival[i] & rival[j] & same)
    preserve = rival & (np.bincount(own, weights=L)[own] >= 2.5)
    good = accept & ~preserve
    within = eligible & good[i] & good[j]
    u, v = links[within].T
    changed = np.zeros(n, bool)
    if direct.any():
        graph = coo_matrix(((L[u] + L[v]) * 0.5, (u, v)), shape=(n, n)).tocsr()
        distance = dijkstra(
            graph,
            directed=False,
            indices=np.flatnonzero(direct),
            limit=reach,
            min_only=True,
        )
        changed = good & (distance <= reach)
    # Recover an ordinary barrier when the selected profile mostly
    # follows the supporting ground. Require an independently repeated
    # level. A grade-following alternative can be the ground itself.
    # Keep the observed top of visible walls even when a different
    # level receives more votes along the whole connected run.
    old = b["centroid"] - high
    weak = b["quality"] <= 0.05
    low = (old < clearance) | (weak & (old < clearance + tolerance))
    proposal = changed & ~offset_mode & low & (chosen > b["centroid"] + 0.25)
    route = within & proposal[i] & proposal[j]
    runs = connected(n, links, route)
    size = np.bincount(runs, weights=L * proposal)[runs]
    buried = np.bincount(runs, weights=L * proposal * ((old <= 0.10) | weak))[runs]
    changed = proposal & (size >= 2.5) & (buried >= size * 0.5)
    direct &= changed
    out = dict(b, heightPrior=changed, offsetPrior=changed & offset_mode)
    if not changed.any():
        return out
    for key in ("quality", "h", "tag", "peak", "hit", "centroid", "occluded", "screen"):
        if key in b:
            out[key] = b[key].copy()
    out.setdefault("occluded", np.zeros(n, bool))
    measured = np.flatnonzero(direct)
    tag = residual[measured].argmin(1)
    unknown = changed & ~direct
    out["hit"][changed] = direct[changed]
    out["occluded"][changed] = unknown[changed]
    out["quality"][changed] = np.where(direct[changed], 0.85, 0.32)
    out["tag"][measured] = tag
    out["tag"][unknown] = peaks.shape[1]
    out["peak"][measured] = peaks[measured, tag]
    out["peak"][unknown] = np.nan
    out["centroid"][changed] = chosen[changed]
    out["h"][changed] = chosen[changed, None]
    if "screen" in out:
        out["screen"][changed] = False
    h = stitch(
        out["h"], 0.18 + out["quality"], joint[within & changed[i] & changed[j]], 0.16
    )
    out["h"] = h
    return out


def physical_top(grade, retaining, *, rise=1.10, cap=0.08, minimum=0.85):
    """Map and supporting side grades only. Inputs end in a two-sided axis."""
    if not (rise > 0 and minimum > 0 and cap >= 0):
        raise ValueError("Invalid assumed rise")
    low, high = grade.min(-1), grade.max(-1)
    kind = retaining.reshape((-1,) + (1,) * (high.ndim - 1))
    return np.where(kind, np.maximum(high + cap, low + minimum), high + rise)


def choose_height(s, f, tag):
    """Prescribe the rise after survey support and position have been fixed."""
    if np.isinf(tag).any() or (tag <= 0).any():
        raise ValueError("Expected positive finite mapped dimensions")
    active = f["active"]
    road = f["deckAnchor"] | f["deckUnknown"]
    grade = np.where(road[:, None, None], f["bottom"][:, :, None], f["ground"])
    high = grade.max(2)
    low = grade.min(2)
    ret = s["retaining"]
    proposed = physical_top(grade, ret)
    tagged = active & np.isfinite(tag)
    # Dimensions read from the low side of a retaining face still
    # have to reach its measured bank. Ordinary heights are clearances.
    mapped = np.where(
        ret[:, None], np.maximum(high, low + tag[:, None]), high + tag[:, None]
    )
    top = np.where(tagged[:, None], mapped, proposed)
    top = np.where(active[:, None], np.maximum(top, f["bottom"] + 0.1), f["top"])
    return dict(
        f,
        top=top,
        topmid=top.mean(1),
        taggedRise=tagged,
        measuredRise=np.zeros_like(active),
        regularized=np.zeros_like(active),
        heightPrior=np.zeros_like(active),
        inferredCrest=active & ~tagged,
    )
