"""Local wall incidence in plan and on compatible supporting surfaces."""

import numpy as np


def sectors(v, e):
    # CCW incidence, expressed at both ends. Side 0 left of a directed edge and 1 right.
    i = np.repeat(np.arange(len(e)), 2)
    n = e.ravel()
    nbr = e[:, ::-1].ravel()
    u = v[nbr] - v[n]
    ang = np.arctan2(u[:, 1], u[:, 0])
    order = np.lexsort((i, ang, n))
    cnt = np.bincount(n, minlength=len(v))
    junction = np.r_[0, np.cumsum(cnt)[:-1]]
    pos = np.arange(len(n))
    nextedge = order[
        np.where(
            pos + 1 == junction[n[order]] + cnt[n[order]], junction[n[order]], pos + 1
        )
    ]
    mask = cnt[n[order]] > 1
    turn = (ang[nextedge] - ang[order]) % (2 * np.pi)
    return np.stack([order[mask], nextedge[mask]], axis=1), turn[mask], cnt


def by_support(plan, a, separation=1.15):
    """A plan junction can join a road barrier and a wall many metres below.

    Partition only joints incident to an elevated section. Preserve XY and
    source edge indices. Recompute the wedges so two upper arms still meet
    when a lower spur lay between them in the angle ordering.
    """
    if "elevated" not in a or not np.any(a["elevated"]):
        return plan
    edge = plan["edge"]
    nodes = edge.ravel()
    level = np.repeat(a["ground"].min(1), 2)
    raised = np.repeat(a["elevated"], 2)
    idx = np.lexsort((level, nodes))
    before, after = idx[:-1], idx[1:]
    fresh = nodes[before] != nodes[after]
    split = (
        ~fresh
        & (level[after] - level[before] > separation)
        & (raised[before] | raised[after])
    )
    if not split.any():
        return plan
    ids = np.cumsum(np.r_[True, fresh | split]) - 1
    remap = np.empty_like(nodes)
    remap[idx] = ids
    e = remap.reshape(edge.shape)
    xy = plan["xy"][nodes[idx[np.r_[True, fresh | split]]]]
    pairs, angle, degree = sectors(xy, e)
    return {
        **plan,
        "xy": xy,
        "edge": e,
        "pairs": pairs,
        "angle": angle,
        "degree": degree,
    }
