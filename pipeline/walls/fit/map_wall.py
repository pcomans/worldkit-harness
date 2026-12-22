"""Measure the value of wall observations by withholding them from the fit.

The 2D recipe has no absolute vertical datum. Installation on both sides
uses only the supplied bare-earth raster. This makes no claim to recover
a bridge deck or a roof from a footprint, or to remove the need for a
terrain model. The rest of the world retains its usual survey.
"""

import numpy as np
from estimator import fit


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


def predict(p, s, ledger):
    """Produce every wall without crest estimates, point profiles or host fits."""
    recipe = dimensions(p, ledger)
    n = len(p["way"])
    off = s["offset"]
    # Sample beyond the center pixels, on each shoulder independently.
    # Keep physical left/right in the same order as the signed map transect.
    bands = [(off * side >= 0.5) & (off * side <= 1.25) for side in (-1.0, 1.0)]
    if not all(band.any() for band in bands):
        raise ValueError("Missing terrain sample offsets")
    sides = np.column_stack([np.median(s["dem"][:, band], axis=1) for band in bands])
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
        "support": np.zeros_like(sides),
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
    # Its provisional crest is discarded. No point evidence ever enters.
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
    )
    return f
