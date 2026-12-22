"""Report what one continuous, exposed wall portion does and what carries it.

One role guides its appearance. A seat can still be required to retain soil.
The choice of visual role cannot authorize an unsupported foundation.
"""

import itertools
from typing import NamedTuple

import numpy as np

ROLES = {
    "R00": "Unresolved",
    "R01": "Enclosure",
    "R02": "Retaining face",
    "R03": "Exposed platform edge",
    "R04": "Guard or divider",
    "R05": "Screen",
    "R06": "Seat",
}


class Decision(NamedTuple):
    role: str
    support: str
    basis: str
    reason: str
    constraint: str


def classify(
    tags,
    *,
    retaining=False,
    bank=False,
    seat=False,
    raised=False,
    building=False,
    platform=False,
    deck=False,
    enclosure=False,
    guard=False,
    roof=False,
    unresolved=False,
):
    """Require evidence for each job. Proximity and business names are not a job."""
    if deck:
        support = "a road deck"
    elif roof:
        support = "a roof or upper terrace"
    elif platform:
        support = "an elevated platform"
    elif raised or unresolved:
        support = "an uncertain upper level"
    elif retaining and bank:
        support = "the lower ground at the bank"
    elif building:
        support = "an uncertain level near a building"
    else:
        support = "local ground"
    hold = "Keep the bank behind this face." if retaining and bank else ""
    if raised or deck or platform:
        hold = "Keep the opening beneath its support."
    if unresolved:
        return Decision(
            "R00", support, "Unknown", "Several support levels remain plausible.", hold
        )
    if tags.get("amenity") == "bench" and seat:
        return Decision(
            "R06",
            support,
            "Mapped use",
            "A mapped bench shares the line. A usable lower side and a broad top fit the survey.",
            hold,
        )
    if tags.get("wall") == "noise_barrier":
        return Decision(
            "R05",
            support,
            "Mapped use",
            "The wall is explicitly mapped as a noise barrier.",
            hold,
        )
    if tags.get("wall") in ("seawall", "flood_wall"):
        return Decision(
            "R02",
            support,
            "Mapped use",
            "The map identifies a water-retaining face.",
            "The water side is not evidence of a second ground surface.",
        )
    if deck:
        return Decision(
            "R04", support, "Inferred", "The trace follows a supported road edge.", hold
        )
    if retaining:
        why = (
            "The map says retaining wall. The survey resolves two ground levels."
            if bank
            else "The map says retaining wall. The grade break is uncertain."
        )
        if tags.get("amenity") == "bench":
            why = "The map also says bench. A usable seating surface could not be established."
        return Decision("R02", support, "Mapped use", why, hold)
    if platform:
        return Decision(
            "R03",
            support,
            "Inferred",
            "A raised edge separates the platform from the lower apron.",
            hold,
        )
    if guard:
        return Decision(
            "R04",
            support,
            "Inferred",
            "A continuous low barrier follows an exposed edge.",
            hold,
        )
    if enclosure and not (raised or building):
        return Decision(
            "R01",
            support,
            "Inferred",
            "A ground-level boundary wraps around an enclosed area.",
            "Keep mapped entrances open.",
        )
    if roof:
        reason = (
            "An upper edge is supported. Its use as a screen or a guard is uncertain."
        )
    elif building:
        reason = "The line overlaps a building. That alone does not identify a parapet."
    elif bank:
        reason = "A grade break alone cannot identify a retaining face."
    else:
        reason = "The map identifies a wall but its job is ambiguous."
    return Decision("R00", support, "Unknown", reason, hold)


def port_ranges(labels):
    """Half-open runs of equal evidence in survey order."""
    if not len(labels):
        return []
    at = [
        0,
        *[i for i in range(1, len(labels)) if labels[i] != labels[i - 1]],
        len(labels),
    ]
    return list(itertools.pairwise(at))


def choose_level(value, length, lower, upper, fraction):
    """Coverage is in metres so dense vertices do not multiply the evidence."""
    valid = (value >= lower) & (value <= upper) & np.isfinite(value)
    return length[valid].sum() >= fraction * length.sum()


def boundaries(p):
    """A map split need not break a closed enclosure."""
    edge = p["edge"]
    count = np.bincount(edge.ravel())
    net = p["network"]
    open_ends = (count[edge] != 2).any(1)
    # A closed chain has no branch or unpaired end. No judgment
    # about the occupants or opacity follows from closure.
    _, ix = np.unique(net, return_inverse=True)
    return np.bincount(ix, weights=open_ends)[ix] == 0


def profile_evidence(base, f, station=None):
    """Measure side relationships independently of the rendered wall width."""
    n = len(f["top"])
    if "mapRise" in f:
        return np.zeros(n, bool), np.zeros(n, bool)
    observed = np.zeros(n, bool)
    seat = np.zeros(n, bool)
    if station is None:
        station = np.arange(n)
    if (np.diff(station) < 0).any():
        raise ValueError("Unsorted evidence")
    found = np.zeros(n, bool)
    upper = f["ground"].mean(1)
    for file in sorted((base / "graphs/ridges").glob("*.npz")):
        with np.load(file) as data:
            # A gate can split one observation interval into two visible
            # bodies. Compare each retained portion at its mounted height.
            rows = data["i"]
            start = np.searchsorted(station, rows)
            count = np.searchsorted(station, rows, "right") - start
            take = np.repeat(np.arange(len(rows)), count)
            if not len(take):
                continue
            i = start[take] + np.arange(len(take)) - (np.cumsum(count) - count)[take]
            if len(np.unique(i)) != len(i):
                raise ValueError(f"Duplicate stations in {file}")
            if found[i].any():
                raise ValueError(f"Duplicate cap evidence in {file}")
            found[i] = True
            peaks = data["modes"][take]
            z = peaks[:, :, 0]
            drop = np.max(peaks[:, :, 14:16], 2)
            valid = (
                (abs(z - f["topmid"][i, None]) <= 0.18)
                & (peaks[:, :, 10] >= 4)
                & (abs(peaks[:, :, 3]) < 0.38)
                & (peaks[:, :, 9] > 0.28)
            )
            observed[i] = valid.any(1)
            rise = z[:, :, None] - upper[i, None, :]
            bearing = np.any((rise >= 0.25) & (rise <= 0.75), 2)
            seat[i] = (
                valid
                & bearing
                & (peaks[:, :, 2] >= 0.23)
                & (peaks[:, :, 2] <= 1.15)
                & (drop >= 0.24)
            ).any(1)
    if not found[f["active"]].all():
        raise ValueError("Missing return evidence for an active wall")
    return observed, seat


def summarize(p, s, f, observed, seat, ledger):
    """One primary role and one physical constraint per continuous host."""
    runs = {}
    length = p["length"]
    lo = f["ground"].mean(1).min(1)
    high = f["ground"].mean(1).max(1)
    enclosed = p["enclosed"] if "enclosed" in p else boundaries(p)
    contact = p.get("contact")
    if contact is None:
        contact = np.select(
            [f["deckUnknown"], f["deckInferred"], f["seatedDeck"]],
            ["unverified", "inferred", "model"],
            default="none",
        )
    deck = np.isin(contact, ["model", "verified", "inferred"])
    building = s["building"][:, 16:21].any(1)
    raised = f["elevated"]
    map_only = "mapRise" in f
    by_rule = "measuredRise" in f
    host_unknown = f.get("uncertainHost", np.zeros(len(deck), bool))
    ledge = f.get("seatedRoof", np.zeros(len(deck), bool))
    inferred = f.get("inferredRoof", np.zeros(len(deck), bool))
    if (inferred & ~ledge).any() or (ledge & (deck | ~raised)).any():
        raise ValueError("Inconsistent rooftop support")
    station = p.get("station", np.arange(len(length)))
    cut = p.get("cut", np.zeros(len(length), int))
    stable = np.argsort(p["way"], kind="stable")
    groups = np.split(
        stable, np.cumsum(np.bincount(p["way"], minlength=len(p["members"])))[:-1]
    )
    for way, indices in zip(p["members"], groups, strict=True):
        w = ledger[way]
        tags = w.get("roles", {})
        retaining = w["kind"] == "retaining_wall"
        parts = []
        if not f["active"][indices].all() or (not len(indices) and "station" not in p):
            raise ValueError("Incomplete wall " + way)
        groups_here = list(
            zip(
                cut[indices],
                contact[indices],
                raised[indices],
                ledge[indices],
                inferred[indices],
            )
        )
        spans = [indices[a:b] for a, b in port_ranges(groups_here)]
        if len(spans) > 1 and way in p.get("wrap", ()):
            # Compare host evidence across the seam, ignoring linear cut IDs.
            if groups_here[0][1:] == groups_here[-1][1:]:
                last = spans.pop()
                spans[0] = np.concatenate((last, spans[0]))
        for ii in spans:
            L = length[ii]

            def fraction(mask, selected=ii, length=L):
                return float(np.average(mask[selected], weights=length))

            road = bool(deck[ii[0]])
            joint = str(contact[ii[0]])
            upper = bool(raised[ii[0]]) or road
            backed = fraction((high - lo) > 0.22) >= 0.45
            house = fraction(building) > 0.50
            specific = ledge[ii[0]]
            roof = specific or (
                upper
                and not road
                and house
                and fraction(f["hostSupport"] > 0.18) > 0.55
            )
            hazard = fraction((high - lo) > 0.65) > 0.55
            low_guard = choose_level(f["topmid"][ii] - high[ii], L, 0.28, 1.65, 0.6)
            risk = (
                joint == "unverified"
                or fraction(host_unknown) > 0.5
                or (
                    upper
                    and not road
                    and not roof
                    and fraction(f["hostSupport"] > 0.18) < 0.25
                )
            )
            d = classify(
                tags,
                retaining=retaining,
                bank=backed,
                seat=fraction(seat) > 0.55,
                raised=upper,
                building=house,
                deck=road,
                roof=roof,
                unresolved=risk,
                enclosure=(bool(w["closed"]) or bool(enclosed[ii[0]])) and not hazard,
                guard=not upper
                and not house
                and hazard
                and low_guard
                and fraction(observed) > 0.5,
            )
            if map_only:
                if tags.get("amenity") == "bench":
                    d = Decision(
                        "R06",
                        d.support,
                        "Mapped use",
                        "The map identifies a seat. The sitting surface and its depth are inferred.",
                        d.constraint,
                    )
                elif retaining:
                    d = d._replace(
                        reason="The map identifies a retaining face. The height follows the terrain grid."
                    )
                if road and d.role == "R04":
                    d = d._replace(
                        reason="The mapped wall follows a bridge edge or divider. Its base follows the reconstructed deck."
                    )
                if not road and fraction(f["unverifiedLevel"]) > 0.5:
                    d = d._replace(
                        support="terrain only, host uncertain",
                        constraint="A nearby deck or building may carry this wall.",
                    )
            body = f["topmid"][ii] - f["base"][ii]
            n_m = float(L.sum())
            tagged = fraction(f["taggedRise"])
            if tagged > 0.95:
                how = "Mapped dimension"
            elif map_only and road:
                how = "Map rule on a road deck"
            elif map_only:
                how = "Map rule on terrain"
            elif by_rule and fraction(f["measuredRise"]) < 0.01:
                how = "Assumed rise on a fitted base"
            elif fraction(observed) > 0.65:
                how = "Survey-supported top"
            elif fraction(observed) < 0.15:
                how = "Inferred top"
            else:
                how = "Partly inferred top"
            order = np.argsort(body)
            middle = body[order[np.searchsorted(np.cumsum(L[order]), 0.5 * n_m)]]
            face = f"{middle:.2f} m median body"
            note = how + " · " + face
            if body.max() - middle > 1:
                note += f" · {body.max():.1f} m max"
            if joint == "unverified":
                support_text = "No confirmed contact"
                d = d._replace(
                    reason="A road level is nearby. The model could not establish a bearing for this wall."
                )
            elif joint == "inferred":
                support_text = "Level inferred"
                if d.role == "R04":
                    d = d._replace(
                        reason="The adjoining barriers suggest this level. Its support is unconfirmed."
                    )
            elif joint == "verified":
                support_text = "Checked deck contact"
            elif joint == "model":
                support_text = "Modeled support"
            elif specific:
                support_text = (
                    "Roof ledge inferred" if inferred[ii[0]] else "Roof ledge modeled"
                )
            elif d.role == "R00" or map_only:
                support_text = "Support unresolved" if risk else "Support inferred"
            else:
                support_text = "Supported by"
            trace = np.column_stack(
                [
                    f["xy"][ii].reshape(-1, 4),
                    f["bottom"][ii].min(1),
                    f["top"][ii].max(1),
                ]
            )
            part = dict(
                **d._asdict(),
                title=ROLES[d.role],
                height=note,
                supportStatus=support_text,
                length=n_m,
                start=int(station[ii[0]]),
                end=int(station[ii[-1]]),
                contact=joint,
                capAgreement=None if map_only else round(fraction(observed), 3),
                trace=np.round(trace, 4).tolist(),
            )
            if "highlight" in p:
                part.update(inPlace=n_m, yellow=float(L @ p["highlight"][ii]))
            parts.append(part)
        runs[way] = {
            "kind": w["kind"],
            "network": w["network"],
            "tags": tags,
            "parts": parts,
        }
    return runs


def footprint_role(tags, body):
    """A broad low strip is compatible with sitting. A polygon alone is not a yard."""
    support = "exterior ground"
    width_proxy = 2 * body["area"] / body["perimeter"]
    slope = np.linalg.norm(body["grade"][1:])
    if tags.get("amenity") == "bench":
        return Decision(
            "R06", support, "Mapped use", "A single seating surface is mapped.", ""
        )
    if tags.get("wall") in ("seawall", "flood_wall", "noise_barrier"):
        return classify(tags)
    if (
        not tags.get("wall")
        and tags.get("access") not in ("no", "private")
        and 0.32 <= body["rise"] <= 0.58
        and 0.32 <= width_proxy <= 1.1
        and slope <= 0.065
        and body["coverage"] >= 0.72
    ):
        return Decision(
            "R06",
            support,
            "Inferred",
            "A low, broad, gently graded strip could be used as a seat.",
            "Sitting is unconfirmed. The wall could also edge a planter.",
        )
    return Decision(
        "R00",
        support,
        "Unknown",
        "A wall footprint and rise are mapped. Its use is unclear.",
        "",
    )
