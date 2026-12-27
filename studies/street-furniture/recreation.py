"""Small field stands and playground equipment for the street model library."""

from math import ceil, cos, pi


def bleachers(p, width, depth, rows, bays):
    if not (
        type(rows) is int
        and 2 <= rows <= 8
        and 0.6 <= depth / rows <= 0.98
        and type(bays) is int
        and bays >= 2
        and 1.3 <= width / bays <= 3
    ):
        raise ValueError("Check seating pitch and support spacing")
    b = p.box
    pitch = depth / rows
    front = -depth / 2
    rise = 0.225
    top = (rows - 1) * rise + 0.45
    back = depth / 2 - 0.05
    if p.lod == 3:
        b("Stands", "steel", 0, 0, top * 0.36, width, depth, top * 0.72)
        b("Upper tier", "plank", 0, back - 0.33, top, width, 0.66, 0.14)
        return
    for i in range(rows):
        y = front + pitch * i
        h = i * rise
        b(
            "Bench plank",
            "plank",
            0,
            y + pitch * 0.70,
            h + 0.405,
            width,
            0.3,
            0.09,
            0.014,
        )
        if i:
            b(
                "Footboard",
                "steel",
                0,
                y + pitch * 0.25,
                h - 0.027,
                width,
                0.34,
                0.054,
                0.008,
            )
        if p.lod < 2:
            b(
                "Edge",
                "steel",
                0,
                y + pitch * 0.7 - 0.151,
                h + 0.4,
                width,
                0.008,
                0.036,
                0,
            )
            for j in range(bays + 1):
                x = (width - 0.24) * (j / bays - 0.5)
                b(
                    "Riser",
                    "iron",
                    x,
                    y + pitch * 0.7,
                    (h + 0.36) / 2,
                    0.063,
                    0.084,
                    h + 0.36,
                    0,
                )
                b(
                    "Cantilever",
                    "iron",
                    x,
                    y + pitch * 0.7,
                    h + 0.331,
                    0.068,
                    0.26,
                    0.058,
                    0,
                )
                if not p.lod:
                    p.pin(
                        "Fastener",
                        "steel",
                        x,
                        y + pitch * 0.7,
                        h + 0.452,
                        0.014,
                        0.006,
                        6,
                        "z",
                    )
                    if i:
                        b(
                            "Deck support",
                            "iron",
                            x,
                            y + pitch * 0.36,
                            h - 0.086,
                            0.06,
                            pitch * 0.74,
                            0.065,
                            0,
                        )
    for j in range(bays + 1):
        x = (width - 0.24) * (j / bays - 0.5)
        b("Rail post", "iron", x, back, (top + 0.68) / 2, 0.059, 0.059, top + 0.68, 0)
        if p.lod < 2:
            b("Skid", "iron", x, 0, 0.026, 0.127, depth, 0.052, 0)
            p.rod(
                "Raker",
                "iron",
                (x, front + 0.06, 0.075),
                (x, back, top - 0.38),
                0.053,
                4,
            )
            if j < bays:
                p.rod(
                    "Tie",
                    "iron",
                    (x, back, 0.09),
                    (x + (width - 0.24) / bays, back, top - 0.31),
                    0.025,
                    5,
                )
    for z in (top - 0.14, top + 0.23, top + 0.65):
        b("Guard rail", "iron", 0, back, z, width - 0.16, 0.06, 0.05, 0)
    for side in (-1, 1):
        x = side * (width / 2 - 0.12)
        p.rod("Side rail", "iron", (x, front + 0.45, 1.1), (x, back, top + 0.65), 0.032)
        b("Side post", "iron", x, front + 0.45, 0.56, 0.05, 0.05, 1.12, 0)


def play(p, width, depth, height, paint):
    if paint not in ("blue", "aqua", "rose") or not (
        1 <= height <= 1.65 and 1.65 <= depth <= 2.6 and 4.8 <= width <= 7
    ):
        raise ValueError("Check play deck height, slide run, footprint and finish")
    b = p.box
    # A landing between a climbing ladder and the flume. +X is uphill.
    x0 = width / 2 - 2.40
    x1 = width / 2 - 1.03
    r = depth / 2 - 0.125
    b("Landing", "iron", (x0 + x1) / 2, 0, height - 0.067, x1 - x0, 2 * r, 0.134, 0.025)
    for s in (-1, 1):
        y = s * r
        for x in (x0, x1):
            b(
                "Tower",
                "cream",
                x,
                y,
                (height + 1.12) / 2,
                0.115,
                0.115,
                height + 1.12,
                0.018,
            )
            if p.lod < 2:
                p.pin("Socket", "steel", x, y, 0.085, 0.086, 0.17, 10, "z")
                p.pin("Cap", paint, x, y, height + 1.13, 0.095, 0.089, 12, "z")
        b(
            "Side guard",
            paint,
            (x0 + x1) / 2,
            y,
            height + 0.45,
            x1 - x0,
            0.093,
            0.85,
            0.044,
        )
        if p.lod < 2:
            p.rod("Grip", "steel", (x0, y, height + 1), (x1, y, height + 1), 0.035, 10)
            for j in (-1, 0, 1):
                x = (x0 + x1) / 2 + j * 0.34
                p.pin(
                    "Porthole rim",
                    "cream",
                    x,
                    y + s * 0.048,
                    height + 0.5,
                    0.132,
                    0.022,
                    16,
                )
                p.pin("Inset", "ink", x, y + s * 0.061, height + 0.5, 0.101, 0.012, 16)
                if not p.lod:
                    p.pin(
                        "Glint",
                        "aqua",
                        x - 0.035,
                        y + s * 0.07,
                        height + 0.54,
                        0.026,
                        0.012,
                        9,
                    )
        # U-shaped rails reach down to either side of the step ladder.
        y = s * 0.405
        p.rod("Stringer", paint, (width / 2 - 0.09, y, 0.03), (x1, y, height), 0.064, 8)
        if p.lod < 2:
            p.rod(
                "Grip",
                "steel",
                (width / 2 - 0.09, y, 0.03),
                (width / 2 - 0.09, y, 0.68),
                0.032,
            )
            p.rod(
                "Grip",
                "steel",
                (width / 2 - 0.09, y, 0.68),
                (x1, y, height + 0.67),
                0.032,
            )
            p.rod("Grip", "steel", (x1, y, height + 0.67), (x1, y, height), 0.032)
    steps = ceil(height / 0.22)
    if p.lod < 3:
        for j in range(1, steps):
            t = j / steps
            b(
                "Tread",
                "steel",
                x1 + 0.94 * (1 - t),
                0,
                t * height,
                0.185,
                0.78,
                0.059,
                0.012,
            )
    # A swept trough with rolled lips and a horizontal run-out at the foot.
    count = (24, 12, 6, 3)[p.lod]
    cross = [
        (-0.48, 0.154),
        (-0.48, -0.066),
        (0.48, -0.066),
        (0.48, 0.154),
        (0.40, 0.154),
        (0.37, 0),
        (-0.37, 0),
        (-0.40, 0.154),
    ]
    n = len(cross)
    verts = []
    faces = []
    for i in range(count + 1):
        t = i / count
        x = x0 - (x0 + width / 2 - 0.06) * t
        z = 0.202 + (height - 0.202) * (0.5 + 0.5 * cos(pi * min(1, t * 1.12)))
        verts.extend((x, y, z + h) for y, h in cross)
        if i:
            for j in range(n):
                a = i * n + j
                c = i * n + (j + 1) % n
                faces.append((a - n, a, c, c - n))
    faces.extend([tuple(range(n)), tuple(reversed(range(count * n, (count + 1) * n)))])
    p.part("Slide", paint, verts, faces, (0, 0, 0), 0.018)
    if p.lod < 3:
        for s in (-1, 1):
            b("Foot", "steel", -width / 2 + 0.43, s * 0.31, 0.08, 0.095, 0.1, 0.16)
