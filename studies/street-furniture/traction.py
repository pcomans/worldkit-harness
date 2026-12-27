"""Overhead contact pairs. X follows the street. Pole axes sit inside the outer width."""

from math import cos, pi, sin


def trolley(k, width, depth, height, setback, tracks=2, spacing=3.6, sag=0.17):
    if (
        tracks not in (1, 2)
        or len(setback) != 2
        or min(setback) < 0.25
        or sum(setback) > width - 6
        or not 0 <= sag < height - 4.5
        or depth < spacing * (tracks - 1) + 2
    ):
        raise ValueError("Invalid contact line or support spacing")
    steel = "steel" if k.lod < 2 else "iron"
    sides = (14, 9, 6, 5)[k.lod]
    cross = depth / 2 - 0.18
    x0, x1 = -width / 2 + setback[0], width / 2 - setback[1]
    pairs = [(lane - (tracks - 1) / 2) * spacing for lane in range(tracks)]
    wires = [pair + sign * 0.31 for pair in pairs for sign in (-1, 1)]
    for x in (x0, x1):
        for y in (-cross, cross):
            # The buried stem takes up small differences in crossfall.
            top = height + 1.48
            k.pin("Mast", steel, x, y, (top - 0.62) / 2, 0.104, top + 0.62, sides, "z")
            if k.lod >= 2:
                continue
            k.pin("Foot", "iron", x, y, 0.18, 0.17, 0.69, sides, "z")
            for z in (0.49, 1.15, height + 0.88, height + 1.34, top):
                k.pin("Band", "iron", x, y, z, 0.119, 0.056, sides, "z")
            if k.lod == 0:
                k.box("Inspection hatch", "iron", x + 0.102, y, 0.86, 0.018, 0.11, 0.26)
                for i in range(6):
                    a = pi * i / 3
                    k.pin(
                        "Bolt",
                        "steel",
                        x + 0.14 * cos(a),
                        y + 0.14 * sin(a),
                        0.535,
                        0.016,
                        0.038,
                        6,
                        "z",
                    )
        # A transverse messenger and two inclined stays take the hanger loads.
        centres = [-cross, *pairs, cross]

        def hook(y):
            return (x, y, height + 0.48 + 0.4 * (y / cross) ** 2)

        for a, b in zip(centres, centres[1:]):
            k.rod("Messenger", "iron", hook(a), hook(b), 0.018, 5 if not k.lod else 3)
        if k.lod < 3:
            for sign in (-1, 1):
                k.rod(
                    "Stay",
                    "iron",
                    (x, sign * cross, height + 1.34),
                    hook(sign * pairs[-1]),
                    0.014,
                    4,
                )
            for pair in pairs:
                k.rod("Dropper", "iron", hook(pair), (x, pair, height + 0.13), 0.019)
                k.rod(
                    "Yoke",
                    steel,
                    (x, pair - 0.4, height + 0.13),
                    (x, pair + 0.4, height + 0.13),
                    0.032,
                )
            for y in wires:
                k.pin("Insulator", "tire", x, y, height + 0.071, 0.039, 0.142, 6, "z")
                if k.lod == 0:
                    for z in (0.04, 0.08, 0.12):
                        k.pin(
                            "Ceramic", "cream", x, y, height + z, 0.059, 0.018, 10, "z"
                        )
                    k.box("Contact clip", "iron", x, y, height, 0.32, 0.04, 0.044)
        else:
            for pair in pairs:
                for side in (-0.31, 0.31):
                    k.rod(
                        "Dropper",
                        "iron",
                        hook(pair),
                        (x, pair + side, height),
                        0.021,
                        3,
                    )
    # Parabolic approximation over one tensioned span. Keep endpoints fixed across levels.
    count = (20, 10, 5, 2)[k.lod]
    for y in wires:

        def contact(i):
            t = i / count
            return (x0 + (x1 - x0) * t, y, height - 4 * sag * t * (1 - t))

        for j in range(count):
            k.rod(
                "Contact",
                "tire",
                contact(j),
                contact(j + 1),
                0.014,
                (6, 4, 3, 3)[k.lod],
            )
