"""Place an entire connected fit in the captured survey world, without editing GLBs."""

import argparse
import hashlib
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import shapely as sh

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
from footprint import wall_body
from patch import Surface
from seating import contact_record, reconcile


def read(file):
    return json.loads(file.read_text())


def write(file, data):
    with file.open("x") as stream:
        json.dump(data, stream, allow_nan=False, separators=(",", ":"))
    return hashlib.sha256(file.read_bytes()).hexdigest()


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def require_source(run, identity):
    if not run.get("transfer") or run["transfer"] != identity:
        raise ValueError(
            "Missing survey identity or capture of another place or survey"
        )


def explicit_openings(ways, gates):
    """Preserve actual gate nodes even on a way absent from the control."""
    if not ways:
        return {}
    return json.loads(
        subprocess.check_output(
            ["node", Path(__file__).with_name("tiles.mjs"), "openings"],
            input=json.dumps(
                {"lines": {k: v["line"] for k, v in ways.items()}, "gates": gates},
                allow_nan=False,
            ).encode(),
        )
    )


def line_parts(shape):
    if shape.is_empty:
        return
    if shape.geom_type == "LineString":
        if shape.length > 1.0e-6:
            yield shape
    elif hasattr(shape, "geoms"):
        for part in shape.geoms:
            yield from line_parts(part)


def intervals(paths, land, lines):
    """Keep the in-scope parts of each station. None denotes no stock line.

    Mapped gates and crossings cut the plan before the control's vertical
    trimming. The latter plays no part in the fitted geometry.
    """
    ids = []
    spans = []
    if lines is not None:
        if not lines:
            return np.empty(0, dtype=int), np.empty((0, 2))
        # Allow submillimetre map projection round-off. Flat caps preserve gates.
        mask = sh.buffer(
            sh.MultiLineString(lines), 0.001, cap_style="flat", join_style="mitre"
        )
        land = sh.intersection(land, mask)
    source = sh.linestrings(paths)
    touched = sh.intersection(source, land)
    for i, shape in enumerate(touched):
        v = paths[i, 1] - paths[i, 0]
        if np.dot(v, v) <= 0:
            raise ValueError("Zero-length map station")
        for part in line_parts(shape):
            t = (np.array(part.coords)[[0, -1]] - paths[i, 0]) @ v / np.dot(v, v)
            ids.append(i)
            spans.append(np.sort(t).clip(0, 1))
    return np.array(ids, int), np.array(spans).reshape(-1, 2)


def footprint_owner(member, raw, place, land, lines, interrupted):
    """A cell selection changes ownership, never the shape of a solid.

    Check the *whole* perimeter against the place and real openings. A
    selection can cut that perimeter in several places or be wholly inside.
    """
    polygon = sh.Polygon(member["line"])
    if not polygon.is_valid or polygon.is_empty:
        raise ValueError(f"{member['key']}: invalid physical footprint")
    visible = polygon if land.covers(polygon) else polygon.intersection(land)
    if visible.area == 0:
        return None
    stations, spans = intervals(raw, place, lines)
    if (
        interrupted
        or not place.covers(polygon)
        or not np.array_equal(stations, np.arange(len(raw)))
        or not np.allclose(spans, [0, 1], rtol=0, atol=1.0e-6)
    ):
        raise ValueError(
            f"{member['key']}: an opening, clipping or host interrupts a physical footprint"
        )
    return np.asarray(visible.representative_point().coords[0])


def outline(clip):
    land = sh.union_all([sh.Polygon(poly[0], poly[1:]) for poly in clip])
    if not land.is_valid:
        raise ValueError("Invalid land outline")
    return land


def span_coverage(members, lengths, scope):
    """Distinguish distant members from gaps cut before seating."""
    indices, pairs = scope
    full = np.bincount(members, weights=lengths)
    inside = np.bincount(
        members[indices],
        weights=(pairs[:, 1] - pairs[:, 0]) * lengths[indices],
        minlength=len(full),
    )

    def account(member, kept):
        present = float(inside[member])
        outside = float(full[member]) - present
        openings = present - float(kept)
        if min(outside, openings) < -1e-4:
            raise ValueError(
                f"Repeated span or placement outside scope on wall {member}"
            )
        return {
            "in_scope_m": present,
            "outside_m": max(0.0, outside),
            "openings_m": max(0.0, openings),
        }

    return account


def classify(raw, plan, top, bottom, stock):
    """Whether any of three cross-sections changed by more than 5 cm.

    Use the same way only. At a stock joint either adjacent box may
    represent the intended section. New geometry always gets a marker.
    """
    if not stock:
        return np.ones(len(raw), bool)

    def sample(a):
        return np.stack([a[:, 0], a.mean(1), a[:, 1]], axis=1).reshape(
            (-1, *a.shape[2:])
        )

    q = sample(raw)
    c = sample(plan)
    lo = sample(bottom)
    hi = sample(top)
    xyz = np.asarray([r["points"] for r in stock])
    xy = xyz[:, :, :2]
    pairs = sh.STRtree(sh.linestrings(xy)).query(
        sh.points(q), predicate="dwithin", distance=0.002
    )
    s, j = pairs
    d = xy[j, 1] - xy[j, 0]
    length = np.linalg.norm(d, axis=1)
    normal = np.stack([-d[:, 1], d[:, 0]], 1) / length[:, None]
    frac = np.clip(((q[s] - xy[j, 0]) * d).sum(1) / length**2, 0, 1)
    center = xy[j, 0] + frac[:, None] * d
    half = normal * np.array([r["width"] for r in stock])[j, None] * 0.5
    sides = np.stack([center - half, center + half], axis=1)
    # The tile writer may reverse a trace. Match both ends of this
    # cross section together, including movement along the trace.
    dev = np.minimum(
        np.linalg.norm(c[s] - sides, axis=2).max(axis=1),
        np.linalg.norm(c[s] - sides[:, ::-1], axis=2).max(axis=1),
    )
    base = xyz[j, 0, 2] + frac * (xyz[j, 1, 2] - xyz[j, 0, 2])
    tops = base + np.array([r["height"] for r in stock])[j]
    same = (
        (abs(hi[s] - tops) <= 0.05 + 1.0e-9)
        & (abs(lo[s] - base) <= 0.05 + 1.0e-9)
        & (dev <= 0.05 + 1.0e-9)
    )
    hit = np.zeros(len(q), bool)
    hit[s[same]] = True
    return ~hit.reshape(-1, 3).all(1)


def owners(records, xy):
    rect = np.asarray([r["rect"] for r in records], dtype=float) * 0.001
    tree = sh.STRtree(sh.box(*rect.T))
    i, j = tree.query(sh.points(xy), predicate="intersects")
    keep = (xy[i] < rect[j, 2:]).all(1)
    result = np.full(len(xy), -1, int)
    result[i[keep]] = j[keep]
    wrong = np.flatnonzero(np.bincount(i[keep], minlength=len(xy)) != 1)
    if len(wrong):
        raise ValueError(
            f"Expected one owner for {len(wrong)} station(s), first near {xy[wrong[0]]}"
        )
    return result


def interp(a, t):
    v = t.reshape((*t.shape, *(1,) * (a.ndim - 2)))
    return a[:, 0:1] * (1 - v) + a[:, 1:2] * v


def unresolved(raw, indices, pairs, lengths, mask, reason):
    """Report only the unbuilt part of each station, in map coordinates."""
    if not mask.any():
        return []
    lines = interp(raw[indices[mask]], pairs[mask])
    return [
        {"line": line.tolist(), "length_m": float(length), "reason": reason}
        for line, length in zip(lines, lengths[mask], strict=True)
    ]


def require_accounted_loss(key, stock, spans):
    """Each removed box must follow an intentionally excluded span.

    Totals alone cannot distinguish two different stretches of equal length.
    The control vertices have already been rounded to millimetres.
    """
    excluded = sh.MultiLineString([s["line"] for s in spans]).buffer(0.002)
    for box in stock:
        if not excluded.covers(sh.LineString(np.asarray(box["points"])[:, :2])):
            raise ValueError(f"Lost existing way {key} near {box['points'][0][:2]}")


def height_readings(top, bottom, length):
    """Body height along the clipped trace. Includes buried portions.

    This is an inspection aid, independent of the fit and of the material.
    In particular the 10 m reporting threshold is never a height limit.
    """
    h = top - bottom
    if not np.isfinite(h).all() or np.any(h < 0):
        raise ValueError("Invalid wall body height")
    low, high = h.min(1), h.max(1)
    fraction = (low > 10).astype(float)
    crossing = (low <= 10) & (high > 10)
    fraction[crossing] = (high[crossing] - 10) / (high[crossing] - low[crossing])
    return {
        "minBody": float(low.min()),
        "meanBody": float(np.average(h.mean(1), weights=length)),
        "maxBody": float(high.max()),
        "over10m": float(fraction @ length),
    }


def assemble(run, context, records, label, outlines=None):
    from solids import box

    p = dict(np.load(run / "graphs/plan.npz"))
    geom = dict(np.load(run / "geometry" / (label + ".npz")))
    path = run / "geometry/supports" / (label + ".npz")
    supports = dict(np.load(path))
    model = dict(np.load(run / "model" / (label + ".npz")))
    raw = p["raw"].reshape(-1, 2, 2)
    if not np.array_equal(p["way"], geom["way"]) or not geom["active"].all():
        raise ValueError("Expected a complete fit with observations in plan order")
    inventory = read(run / "ledger/walls.json")
    keys = list(inventory)
    if keys != list(p["members"]):
        raise ValueError("Plan order differs from inventory")
    hosts = {}
    caps = None
    if "mapRise" in model:
        from parapets import ownership

        if outlines is None:
            raise ValueError(
                "Map arm requires --osm with the capture's original extract"
            )
        roads = read(run / "graphs/context.json")["ways"]
        hosts = ownership(inventory, roads, outlines)
    geom, supports, mounted = reconcile(p, model, geom, supports, records, hosts)
    clear = np.zeros(len(p["way"]), bool)
    cut = clear.copy()
    if "mapRise" in model:
        from parapets import abutments

        caps = np.asarray(
            [tri for row in records for tri in row["decks"]], float
        ).reshape(-1, 3, 3)
        crest, clear = abutments(p, model, geom["plan"], inventory, roads, caps)
        cut = (crest < model["top"]).any(1) & ~clear
        geom["top"][cut] = crest[cut]
    land = outline(context["clip"])
    place = outline(context["placeClip"]) if "placeClip" in context else land
    scope = intervals(raw, land, None)
    # The solver sees separate, contiguous runs. Stock barriers, gate cuts,
    # mesh IDs and accounting all belong to the original map way.
    runs = defaultdict(list)
    for name, row in inventory.items():
        runs[row.get("source", name)].append(name)
    way_index = {name: i for i, names in enumerate(runs.values()) for name in names}
    way = np.array([way_index[name] for name in keys])[p["way"]]
    account = span_coverage(way, p["length"], scope)
    openings = {b["source_key"]: b["lines"] for b in context["barrierLines"]}
    mapped = set(openings)
    unmapped = {
        name: inventory[name]
        for key, names in runs.items()
        if key not in mapped
        for name in names
    }
    gates = explicit_openings(unmapped, context["openings"])
    for key, names in runs.items():
        if key not in mapped:
            openings[key] = [line for name in names for line in gates[name]]
    stock = defaultdict(list)
    for rec in records:
        for b in rec["boxes"]:
            stock[b["key"]].append(b)
    groups = defaultdict(list)
    summary = {}
    track = []
    terrain = None
    support_station = defaultdict(list)
    for row, station in enumerate(supports["station"]):
        if supports["active"][row]:
            support_station[station].append(row)
    for k, (key, names) in enumerate(runs.items()):
        m = inventory[names[0]]
        bridges = sorted({bridge for name in names for bridge in hosts.get(name, [])})
        sel = np.flatnonzero(way == k)
        ii, t = intervals(raw[sel], land, openings[key])
        i = sel[ii]
        length = (t[:, 1] - t[:, 0]) * p["length"][i]
        coverage = account(k, length.sum())
        owner = None
        supplied = []
        if m.get("roles", {}).get("area") == "yes" and openings[key] != []:
            owner = footprint_owner(
                m,
                raw[sel],
                place,
                land,
                openings[key],
                bridges or clear[sel].any() or mounted["deckAnchor"][sel].any(),
            )
            if owner is None:
                # A coincident boundary can have length but no selected area.
                supplied = unresolved(
                    raw, i, t, length, np.ones(len(i), bool), "outside_footprint"
                )
                coverage = {
                    "in_scope_m": 0.0,
                    "outside_m": float(p["length"][sel].sum()),
                    "openings_m": 0.0,
                }
                i, t, length = i[:0], t[:0], length[:0]
            else:
                # Build one shell and record its full perimeter. Keep the
                # selected perimeter separate so it is never counted twice.
                i = sel
                t = np.tile([0.0, 1.0], (len(i), 1))
                length = p["length"][i]
                if coverage["outside_m"] > 1.0e-6:
                    coverage["owned_outside_m"] = coverage["outside_m"]
        omitted = float(length[clear[i]].sum())
        unplaced = unresolved(raw, i, t, length, clear[i], "crossing_clearance")
        if omitted:
            keep = ~clear[i]
            i, t, length = i[keep], t[keep], length[keep]
        if bridges:
            skip = mounted["withheld"][i]
            existing = mounted["provided"][i]
            skip &= ~existing
            missing = float(length[skip].sum())
            unplaced.extend(unresolved(raw, i, t, length, skip, "no_deck_support"))
            provided = float(length[existing].sum())
            supplied.extend(unresolved(raw, i, t, length, existing, "existing"))
            skip |= existing
            i, t, length = i[~skip], t[~skip], length[~skip]
        drawn = sum(
            np.linalg.norm(np.diff(np.array(b["points"])[:, :2], axis=0))
            for b in stock[key]
        )
        summary[key] = {
            **coverage,
            "network": m.get("sourceNetwork", m["network"]),
            **({"surveyRuns": len(names)} if len(names) > 1 else {}),
            "kind": m["kind"],
            "control": float(drawn),
            "inPlace": float(length.sum()),
            "plan": float(p["length"][sel].sum()),
            "sections": len(i),
            "unplaced": unplaced,
            "yellow": 0.0,
            "missingStock": not stock[key],
            "openings": "controlPlan" if key in mapped else "explicitGates",
            "roadContact": contact_record(mounted, i, length),
        }
        if bridges:
            summary[key]["roadContact"].update(
                bridgeOutlines=bridges, withheld=missing, existing=provided
            )
            if len(names) > 1:
                # Only some runs of a split way may be deck mounted.
                summary[key]["roadContact"]["bridgeStations"] = np.unique(
                    i[np.isin(p["members"][p["way"][i]], list(hosts))]
                ).tolist()
        if omitted or cut[i].any():
            summary[key]["roadContact"].update(
                abutments=[
                    [int(s), *map(float, geom["top"][s])] for s in np.unique(i[cut[i]])
                ],
                clipped=float(length[cut[i]].sum()),
                omitted=omitted,
            )
        if not len(i):
            if drawn > 0.01:
                require_accounted_loss(key, stock[key], unplaced + supplied)
            continue
        if length.sum() > p["length"][sel].sum() + 1.0e-4:
            raise ValueError(f"Repeated clipped span on {key}")
        src = interp(raw[i], t)
        if m.get("roles", {}).get("area") == "yes":
            if owner is None:
                raise ValueError(f"{key}: no selected area for physical footprint")
            if terrain is None:
                with np.load(run / "graphs/survey.npz") as s:
                    terrain = {k: s[k] for k in ("offset", "building", "span", "dem")}
            samples = {k: (v if k == "offset" else v[i]) for k, v in terrain.items()}
            mesh, area = wall_body(m, src, length, samples)
            grade = np.asarray(area["grade"])
            level = grade[0] + (src - area["origin"]) @ grade[1:]
            readings = height_readings(
                level + area["rise"], level - area["embed"], length
            )
            summary[key].update(readings, footprint=area, yellow=float(length.sum()))
            track.append(np.column_stack([i, t, np.ones(len(i)), length]))
            groups[(key, m["kind"], True, False)].append((owner, mesh))
            continue
        plan, top, bottom = (interp(geom[c][i], t) for c in ["plan", "top", "bottom"])
        summary[key].update(height_readings(top, bottom, length))
        highlight = classify(src, plan, top, bottom, stock[key])
        summary[key]["yellow"] = float(length[highlight].sum())
        active = box(plan, top, bottom)
        centers = src.mean(1)
        track.append(np.column_stack([i, t, highlight, length]))
        for j in range(len(i)):
            groups[(key, m["kind"], bool(highlight[j]), False)].append(
                (centers[j], active[j])
            )
        shelf = [(j, row) for j, idx in enumerate(i) for row in support_station[idx]]
        if shelf:
            dest, source = np.array(shelf).T
            if not (supports["way"][source] == p["way"][i[dest]]).all():
                raise ValueError("Mismatched support")
            q = box(
                *(
                    interp(supports[c][source], t[dest])
                    for c in ["plan", "top", "bottom"]
                )
            )
            for station, j, mesh in zip(dest, source, q, strict=True):
                material = (
                    tuple(supports["colour"][j])
                    if supports["bearing"][j]
                    else "building"
                )
                groups[(key, material, False, True)].append((centers[station], mesh))
    packed, sections = pack(records, groups, track)
    # The terrain patch uses solver IDs. A bridge may carry just one run.
    return packed, summary, sections, scope, caps, set(hosts)


def pack(records, groups, track):
    """A cell selection can exclude every wall in the place."""
    packed = defaultdict(list)
    if not groups and not track:
        return packed, np.empty((0, 5))
    allcenters = np.stack([xy for group in groups.values() for xy, _ in group])
    for level in (18, 17, 16):
        tiles = [r for r in records if r["L"] == level]
        index = owners(tiles, allcenters)
        offset = 0
        for (key, mat, yellow, support), values in groups.items():
            subset = index[offset : offset + len(values)]
            offset += len(values)
            mesh = np.stack([m for xy, m in values])
            for owner in np.unique(subset):
                triangles = mesh[subset == owner]
                packed[tiles[owner]["id"]].append(
                    {
                        "key": key,
                        "material": "deck" if isinstance(mat, tuple) else mat,
                        **({"bearingColour": mat} if isinstance(mat, tuple) else {}),
                        "support": support,
                        "changed": yellow,
                        "vertices": triangles.ravel().tolist(),
                    }
                )
        if offset != len(index):
            raise ValueError("Missing piece")
    return packed, np.vstack(track)


def generate(study, capture, stock, output, key, osm=None):
    run = study / "whole"
    sys.path.insert(0, str(run))
    from freeze_study import check_predictions, verify

    verify(key)
    check_predictions(key)
    label = key + "fit"
    index = read(capture / "index.json")
    policy = read(run / "protocol/run.json")
    require_source(policy, index.get("identity"))
    context = read(capture / "map.json")
    if (
        context["origin"] != index["identity"]["origin"]
        or digest(capture / "map.json") != index["mapHash"]
        or digest(capture / "materials.zst") != index["materialsHash"]
    ):
        raise ValueError("Changed capture map, frame or materials")
    inventory = read(stock / "input.json")
    if digest(capture / "index.json") != inventory["sourceHash"]:
        raise ValueError("Tile extraction from a different capture")
    records = inventory["records"]
    if [r["id"] for r in records] != [r["id"] for r in index["index"]]:
        raise ValueError("Different tile inventory")
    if digest(stock / "input.json") != (stock / "input.sha256").read_text().strip():
        raise ValueError("Changed tile extraction")
    outlines = None
    if osm is not None:
        outlines = json.loads(
            subprocess.check_output(
                ["node", Path(__file__).with_name("source.mjs"), "bridges", osm],
                input=json.dumps(index["identity"]).encode(),
            )
        )
    pieces, summary, track, scope, caps, raised = assemble(
        run, context, records, label, outlines
    )
    output.mkdir()
    coverage = write(output / "coverage.json", summary)
    np.save(output / "sections.npy", track)
    if policy.get("build"):
        # Classify only what survived placement. Gates split a trace and a deck
        # or roof can change the job of an otherwise unremarkable wall.
        from placed_purpose import placed_roles

        with (
            np.load(run / "graphs/plan.npz") as plan_data,
            np.load(run / "graphs/survey.npz") as survey,
            np.load(run / "model" / (label + ".npz")) as fitted,
        ):
            roles = placed_roles(
                run, dict(plan_data), {"building": survey["building"]}, dict(fitted),
                read(run / "ledger/walls.json"), summary, track,
            )
        write(output / "purposes.json", roles)
    print(
        "Original, placed and changed metres",
        *[
            round(sum(k[t] for k in summary.values()), 2)
            for t in ("control", "inPlace", "yellow")
        ],
        flush=True,
    )
    bodies = {k for k, row in summary.items() if "footprint" in row}
    surface = Surface(
        run, label, "seam-patch" + key, bodies, track, scope, raised, caps
    )

    def ground_file(r):
        path = stock / (r["id"] + ".json")
        if digest(path) != r["landHash"]:
            raise ValueError(f"Changed ground data on {r['id']}")
        return path

    if "tubeOpenings" not in context:
        raise ValueError("Capture lacks tubeOpenings. Rebuild the scene.")
    neighbours = (
        read(ground_file(r))
        for r in records
        if r["L"] >= 16 and r["land"] and surface.near(r["rect"], margin=surface.blend)
    )
    surface.protect_grade(neighbours, context["tubeOpenings"])
    plan = {
        "sourceHash": inventory["sourceHash"],
        "ways": list(summary),
        "tiles": {},
        "stock": digest(stock / "input.json"),
        "predictions": digest(run / "protocol/predictions.json"),
        "coverage": coverage,
        "sections": digest(output / "sections.npy"),
    }
    for r in records:
        k = r["id"]
        ground = []
        if r["L"] >= 16 and r["land"]:
            path = ground_file(r)
            if surface.near(r["rect"]):
                ground = surface.tile(r, read(path))
        if not ground and k not in pieces:
            continue
        plan["tiles"][k] = write(
            output / (k + ".json"), {"pieces": pieces[k], "ground": ground}
        )
    plan["surface"] = write(output / "surface.json", surface.stats)
    print(surface.stats, flush=True)
    verify(key)
    check_predictions(key)
    write(output / "plan.json", plan)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("study", "capture", "stock", "output"):
        p.add_argument(name, type=Path)
    p.add_argument("--key", default="final")
    p.add_argument(
        "--osm", type=Path, help="Original OSM extract for map-only wall placement"
    )
    opts = p.parse_args()
    generate(
        opts.study.resolve(), opts.capture, opts.stock, opts.output, opts.key, opts.osm
    )
