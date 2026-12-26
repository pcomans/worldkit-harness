"""Walls from the map, standing on the ground at their two sides.

The map gives a wall's line, kind and height. The survey gives the ground at
each side (side_grade.py) and says nothing here of the wall's own top. This
makes no claim to recover a bridge deck or a roof from a footprint.
"""

import numpy as np
from estimator import fit
from side_grade import (
    BINS,
    carry,
    from_wall,
    ground_returns,
    lowest_returns,
    side_grade,
    wall_position,
)


def dimensions(p, ledger):
    """Pure map prescription. Store relative dimensions before any placement."""
    tag = []
    retaining = []
    seat = []
    for k in p["members"]:
        r = ledger[k]
        if r["kind"] not in ("wall", "retaining_wall"):
            raise ValueError(f"Unsupported mapped barrier {k}")
        if "height_m" in r:
            value = r["height_m"]
            if (
                isinstance(value, bool)
                or not isinstance(value, (float, int))
                or not 0 < value < np.inf
            ):
                raise ValueError(f"Invalid mapped height for {k}")
        else:
            value = np.nan
        tag.append(value)
        retaining.append(r["kind"] == "retaining_wall")
        seat.append(r.get("roles", {}).get("amenity") == "bench")
    given, ret, bench = (np.asarray(a)[p["way"]] for a in (tag, retaining, seat))
    nominal = np.where(bench, 0.48, np.where(ret, 0.85, 1.1))
    rise = np.where(np.isfinite(given), given, nominal)
    width = np.where(bench, 0.5, np.where(ret, 0.4, 0.3))
    return {
        "rise": rise,
        "width": width,
        "kind": ret,
        "seat": bench,
        "tagged": np.isfinite(given),
    }


def predict(p, s, ledger, profiles):
    """Produce every wall without crest estimates or host fits.

    `profiles`: the survey's returns across each station. A wall is drawn on
    its mapped line, with the ground the survey shows at the two sides of the
    wall itself (side_grade.py)."""
    recipe = dimensions(p, ledger)
    n = len(p["way"])
    off = s["offset"]
    returns = ground_returns(profiles)
    at_line, _ = side_grade(s["dem"], off, *returns)
    bins = wall_position(p, recipe["kind"], at_line, *returns)
    # The side the wall stands on is read past it, the other one at its line.
    profiles = from_wall(profiles, BINS, bins, empty=-1000000)
    coarse = np.rint(bins * 0.1 / (off[1] - off[0])).astype(int)
    dem, span = (from_wall(s[k], off, coarse) for k in ("dem", "span"))
    # Physical left and right, in the order of the signed map transect.
    sides, seen = side_grade(dem, off, *ground_returns(profiles))
    under = [(off * side >= 0.5) & (off * side <= 2) for side in (-1, 1)]
    hidden = np.column_stack([span[:, near].any(1) for near in under])
    lowest = lowest_returns(profiles)
    sides, carried, laid, rises = carry(p, sides, seen, hidden, lowest)
    if not np.isfinite(sides).all():
        raise ValueError(
            f"No terrain grade for station {np.flatnonzero(~np.isfinite(sides).all(1))[0]}"
        )
    off_center = abs(off) <= 1.25
    unresolved = (s["span"][:, off_center] | s["building"][:, off_center]).any(1)
    yes = np.ones(n, bool)
    no = np.zeros(n, bool)
    zero = np.zeros(n)
    x = {
        "ground": sides,
        "slope": np.zeros_like(sides),
        "support": seen.astype(float),
        "ready": yes,
        "usable": no,
        "active": yes,
        "contact": no,
        "reliability": zero,
        "crest": zero,
        "centralCount": np.zeros(n, int),
    }
    ret = recipe["kind"]
    # Same connected grade solver and wedge ownership as the surveyed fit.
    # Its provisional crest is discarded.
    f = fit(p, {"retaining": ret}, x)
    high = f["ground"].max(2)
    low = f["ground"].min(2)
    rise = recipe["rise"][:, None]
    margin = np.where(recipe["tagged"], 0.0, 0.08)
    top = np.where(
        ret[:, None], np.maximum(high + margin[:, None], low + rise), high + rise
    )
    f.update(
        top=top,
        topmid=top.mean(1),
        width=recipe["width"],
        strength=zero,
        elevated=no,
        hostSupport=zero,
        label=np.full(n, -1, int),
        overhead=no,
        occluded=no,
        capUse=no,
        nudge=zero,
        deckAnchor=no,
        deckUnknown=no,
        deckReturn=no,
        deckInferred=no,
        deckOffset=zero,
        taggedRise=recipe["tagged"],
        inferredCrest=~recipe["tagged"],
        mapRise=recipe["rise"],
        unverifiedLevel=unresolved,
        proposedFoot=f["foot"].copy(),
        extended=no,
        carried=carried,
        laid=laid,
        rises=rises,
        beside=bins * 0.1,
    )
    return f
