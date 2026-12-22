"""Interpret the exact wall portions left after clipping, seating and gates."""

import numpy as np

import purpose


def installed(indices, sections, model, placed):
    """Apply the placement receipt, then trim every measured dimension to the drawn interval."""
    station = sections[:, 0].astype(int)
    if (
        not np.array_equal(station, sections[:, 0])
        or not np.isin(station, indices).all()
    ):
        raise ValueError("Section outside its mapped trace")
    t = sections[:, 1:3]
    if not ((t[:, 0] >= 0) & (t[:, 0] < t[:, 1]) & (t[:, 1] <= 1)).all():
        raise ValueError("Invalid station portion")
    if not np.isin(sections[:, 3], [0, 1]).all() or not (sections[:, 4] > 0).all():
        raise ValueError("Invalid highlighting or length")
    if ((np.diff(station) == 0) & (t[1:, 0] < t[:-1, 1])).any():
        raise ValueError("Overlapping station portions")
    base = model["bottom"][station].copy()
    road = placed["roadContact"]
    direct = (model["seatedDeck"] & ~model["deckInferred"])[station]
    mapped = "bridgeOutlines" in road
    if mapped:
        if (
            "mapRise" not in model
            or not road["bridgeOutlines"]
            or direct.any()
            or model["deckInferred"][station].any()
            or model["deckUnknown"][station].any()
        ):
            raise ValueError("Invalid map bridge ownership")
        direct = np.isin(station, road.get("bridgeStations", station))
    seen = set()
    state = np.full(len(station), "none", dtype="U12")
    state[model["deckUnknown"][station]] = "unverified"
    state[model["deckInferred"][station]] = "inferred"
    if "inferredBases" not in road:
        raise ValueError(
            "Missing inferredBases in road contact ledger, repeat placement"
        )
    needed = set(station[model["deckInferred"][station]])
    for k, a, b in road["inferredBases"]:
        if k not in needed or not np.isfinite([a, b]).all():
            raise ValueError("Invalid inferred road contact")
        needed.remove(k)
        base[station == k] = [a, b]
    if needed:
        raise ValueError("Incomplete inferred road contact ledger, repeat placement")
    for k, contact, offset, a, b in road["stations"]:
        if mapped and (not contact or not np.isfinite([offset, a, b]).all()):
            raise ValueError("Invalid map bridge bearing")
        if k in seen:
            raise ValueError("Duplicate road contact")
        seen.add(k)
        selected = station == k
        if contact:
            base[selected] = [a, b]
        state[selected] = "verified" if contact else "unverified"
    if seen != set(station[direct]):
        raise ValueError("Incomplete road contact ledger, repeat placement")
    for status, metric in (
        ("verified", "seated"),
        ("inferred", "inferred"),
        ("unverified", "unsupported"),
    ):
        if not np.isclose(
            sections[state == status, 4].sum(), road[metric], atol=1.0e-6, rtol=0
        ):
            raise ValueError("Incorrect road contact length for " + status)
    if mapped:
        rise = model["top"][station] - model["bottom"][station]
        rise[direct] = model["mapRise"][station[direct], None]
        top = base + rise
    else:
        top = base + model["top"][station] - model["bottom"][station]
    clipped = set()
    for k, a, b in road.get("abutments", []):
        select = station == k
        if (
            "mapRise" not in model
            or placed["kind"] != "retaining_wall"
            or mapped
            or k in clipped
            or not select.any()
            or not np.isfinite([a, b]).all()
            or (base[select] >= [a, b]).any()
            or (model["top"][k] < [a, b]).any()
        ):
            raise ValueError("Invalid abutment height")
        clipped.add(k)
        top[select] = [a, b]

    def interp(a):
        return a[:, 0, None] + np.diff(a, axis=1) * t

    xy = model["xy"][station]
    res = {
        "xy": np.stack([interp(xy[:, :, ax]) for ax in (0, 1)], axis=2),
        "bottom": interp(base),
        "top": interp(top),
        "contact": state,
    }
    for k, total in [
        ("inPlace", sections[:, 4].sum()),
        ("yellow", sections[:, 3] @ sections[:, 4]),
    ]:
        if not np.isclose(total, placed[k], atol=1.0e-5, rtol=0):
            raise ValueError("Incorrect placed length for " + k)
    return res


def placed_roles(base, p, s, f, ledger, coverage, rows):
    """Form continuous visible sections before estimating role and cap support."""
    if set(ledger) != set(p["members"]):
        raise ValueError("Different set of mapped traces")
    # Placement receipts account for contact lengths per original map way.
    # Purpose evidence, including closure, belongs to each surveyed run.
    source = [ledger[name].get("source", name) for name in p["members"]]
    if set(coverage) != set(source):
        raise ValueError("Different set of mapped traces")
    run = p["way"]
    if rows.ndim != 2 or rows.shape[1] != 5 or not np.isfinite(rows).all():
        raise ValueError("Invalid sections file")
    rows = rows[np.lexsort((rows[:, 1], rows[:, 0]))]
    station = rows[:, 0].astype(int)
    if (station < 0).any() or (station >= len(p["way"])).any():
        raise ValueError("Invalid station index")
    owner = run[station]
    if not np.allclose(
        rows[:, 4],
        (rows[:, 2] - rows[:, 1]) * p["length"][station],
        atol=1.0e-6,
        rtol=0,
    ):
        raise ValueError("Incorrect station lengths")
    pos = {k: f[k][station].copy() for k in ["xy", "bottom", "top"]}
    state = np.full(len(station), "none", dtype="U12")
    bodies = {}
    source_id = {key: i for i, key in enumerate(coverage)}
    source_at = np.asarray([source_id[key] for key in source], dtype=int)[run]
    selected = source_at[station]
    for key, i in source_id.items():
        indices = np.flatnonzero(source_at == i)
        mask = selected == i
        sections = rows[mask]
        placed = coverage[key]
        if "footprint" in placed:
            xy = p["raw"][indices].reshape(-1, 2, 2)
            wall = ledger[p["members"][run[indices[0]]]]
            bodies[key] = installed_body(wall, indices, xy, sections, placed)
            continue
        data = installed(indices, sections, f, placed)
        for k, values in pos.items():
            values[mask] = data[k]
        state[mask] = data["contact"]
    names = (
        "active",
        "ground",
        "taggedRise",
        "hostSupport",
        "elevated",
        "uncertainHost",
        "seatedRoof",
        "inferredRoof",
        "measuredRise",
        "mapRise",
        "unverifiedLevel",
    )
    fit = {k: f[k][station] for k in names if k in f}
    fit.update(**pos, base=pos["bottom"].mean(1), topmid=pos["top"].mean(1))
    # Never pool the two sides of an opening, even within one sample.
    cut = np.zeros(len(rows), int)
    cut[1:] = np.cumsum(
        (np.diff(station) != 1)
        | (np.diff(run[station]) != 0)
        | (rows[:-1, 2] < 1.0 - 1.0e-8)
        | (rows[1:, 1] > 1.0e-8)
    )
    # The map origin is not an opening. Join across it only if both
    # adjacent stations actually survived to the vertex.
    ends = set(station[rows[:, 2] >= 1.0 - 1.0e-8])
    starts = set(station[rows[:, 1] <= 1.0e-8])
    wrap = set()
    for i, name in enumerate(p["members"]):
        if ledger[name]["closed"]:
            indices = np.flatnonzero(run == i)
            if len(indices) and indices[0] in starts and indices[-1] in ends:
                wrap.add(name)
    part = {
        "wrap": wrap,
        "station": station,
        "cut": cut,
        "way": owner,
        "members": p["members"],
        "contact": state,
        "enclosed": purpose.boundaries(p)[station],
        "highlight": rows[:, 3],
        "length": rows[:, 4],
    }
    observed, seat = purpose.profile_evidence(base, fit, station)
    by_run = purpose.summarize(
        part, {"building": s["building"][station]}, fit, observed, seat, ledger
    )
    runs = {}
    for name, key in zip(p["members"], source, strict=True):
        row = ledger[name]
        if key not in runs:
            runs[key] = {
                **by_run[name],
                "network": row.get("sourceNetwork", row["network"]),
                "height_m": row.get("height_m"),
                "parts": [],
            }
        runs[key]["parts"].extend(by_run[name]["parts"])
    for key, body in bodies.items():
        runs[key]["parts"] = [body]
    return runs


def installed_body(wall, indices, xy, sections, placed):
    """One solid footprint has one primary role, including at the end returns."""
    info = placed["footprint"]
    if (
        not np.array_equal(indices, sections[:, 0])
        or not np.allclose(sections[:, 1:4], [0, 1, 1], rtol=0, atol=1.0e-6)
        or not np.allclose(
            [placed["inPlace"], placed["yellow"], sections[:, 4].sum()],
            info["perimeter"],
            rtol=0,
            atol=1.0e-5,
        )
    ):
        raise ValueError("incomplete wall footprint")
    tags = wall.get("roles", wall.get("tags", {}))
    d = purpose.footprint_role(tags, info)
    grade = np.asarray(info["grade"])
    z = grade[0] + (xy - info["origin"]) @ grade[1:]
    trace = np.column_stack(
        [xy.reshape(-1, 4), z.min(1) - info["embed"], z.max(1) + info["rise"]]
    )
    return dict(
        **d._asdict(),
        title=purpose.ROLES[d.role],
        length=placed["inPlace"],
        yellow=placed["yellow"],
        inPlace=placed["inPlace"],
        start=int(indices[0]),
        end=int(indices[-1]),
        capAgreement=None,
        trace=np.round(trace, 4).tolist(),
        supportStatus="Support inferred",
        contact="none",
        height=f"Mapped rise {info['rise']:.2f} m · Solid footprint {info['area']:.1f} m²",
    )
