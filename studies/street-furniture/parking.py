"""A split-level parking structure. The two kerb heights are relative to the centre."""

from math import ceil


def gate(k, x, y, ground, ceiling, inbound):
    # Arm swings out from the driver's side. Leave a clear passage beside the kiosk.
    side = -1 if inbound else 1
    post = x + side * 1.82
    z = ground
    k.box("Reader", "ochre", post, y, z + 0.55, 0.43, 0.58, 1.1, 0.05)
    k.box("Gate", "cream", x, y, z + 0.94, 3.65, 0.09, 0.115, 0.01)
    k.box("Clearance", "amber", x, y - 2.25, z + 2.34, 4.62, 0.14, 0.155, 0.02)
    length = ceiling - ground - 2.6
    for sign in (-1, 1):
        k.pin(
            "Chain",
            "iron",
            x + sign * 1.99,
            y - 2.25,
            z + 2.34 + length / 2,
            0.014,
            length,
            6,
            "z",
        )
    if k.lod > 1:
        return
    for i in range(-3, 4):
        k.box(
            "Reflector", "rose", x + i * 0.52, y - 0.048, z + 0.94, 0.22, 0.008, 0.105
        )
    for i in range(-4, 5):
        k.box("Warning", "tire", x + i * 0.5, y - 2.324, z + 2.34, 0.25, 0.012, 0.15)
    k.box("Head", "iron", post, y, z + 1.16, 0.48, 0.58, 0.21, 0.04)
    k.box("Card", "ink", post - side * 0.241, y, z + 1.17, 0.014, 0.24, 0.14)
    k.pin(
        "Lens",
        "aqua" if inbound else "rose",
        post,
        y - 0.302,
        z + 1.17,
        0.065,
        0.032,
        12,
    )
    if not inbound:
        return
    bx, by = post - 0.9, y + 1.5
    k.box("Booth", "steel", bx, by, z + 0.48, 1.46, 2.25, 0.96, 0.035)
    k.box("Booth", "ink", bx, by, z + 1.59, 1.39, 2.17, 1.26)
    k.box("Booth", "iron", bx, by, z + 2.28, 1.68, 2.48, 0.15, 0.04)
    for i in (-1, 1):
        for j in (-1, 0, 1):
            k.box(
                "Mullion",
                "steel",
                bx + i * 0.694,
                by + j * 1.064,
                z + 1.56,
                0.06,
                0.058,
                1.25,
            )
    k.box("Counter", "cream", bx + 0.73, by, z + 0.98, 0.26, 1.48, 0.06)
    if not k.lod:
        for i in (-1, 1):
            k.pin(
                "Reader",
                "ochre",
                post - 0.4,
                by + i * 1.48,
                z + 0.51,
                0.083,
                1.03,
                12,
                "z",
            )
            k.pin(
                "Tape",
                "cream",
                post - 0.4,
                by + i * 1.48,
                z + 0.85,
                0.085,
                0.085,
                12,
                "z",
            )


def garage(k, width, depth, levels, height, rise, entrance, exit, bays):
    if not (width >= 32 and depth >= 22 and levels >= 2 and bays >= 4 and rise >= 2.74):
        raise ValueError("Insufficient garage dimensions")
    w, d = width / 2, depth / 2
    low = min(entrance, exit) - 3.1
    pitch = width / bays
    cap = height - 1.05

    # Stagger the two banks by whole storeys on hills. The shared roof stays level.
    def first(z):
        return cap - min(levels - 2, int((cap - z - 2.75) // rise)) * rise

    if cap - max(entrance, exit) < 2.75:
        raise ValueError("No room for the vehicle entrance")
    core = pitch * 0.41
    k.box(
        "Core",
        "cement",
        0,
        -d + 2.22,
        (height + low) / 2,
        core * 2,
        4.44,
        height - low,
        0.032,
    )
    k.box("Core", "cement", 0, -d + 2.4, height + 0.56, core * 1.86, 4.14, 1.12, 0.028)
    for side, ground in [(-1, exit), (1, entrance)]:
        start = first(ground)
        centre = side * w / 2
        k.box(
            "Sill", "cement", centre, d - 0.18, (start + low) / 2, w, 0.34, start - low
        )
        k.box(
            "Sill",
            "cement",
            side * (w - 0.18),
            0,
            (start + low) / 2,
            0.34,
            depth - 0.6,
            start - low,
        )
        lane = side * w * 0.59
        for a, b in [(core, w * 0.59 - 2.62), (w * 0.59 + 2.62, w)]:
            k.box(
                "Sill",
                "cement",
                side * (a + b) / 2,
                -d + 0.43,
                (ground + low + 0.76) / 2,
                b - a,
                0.24,
                ground - low + 0.76,
            )
        if k.lod < 3:
            gate(k, lane, -d + 3.05, ground, start, side > 0)
        for u in [w - 0.48, core + 0.4, w * 0.8]:
            for y in [-d + 0.61, d - 0.61]:
                k.box(
                    "Pier",
                    "cement",
                    side * u,
                    y,
                    (low + cap) / 2,
                    0.59,
                    0.66,
                    cap - low,
                    0.025,
                )
        for j in range(1, bays):
            y = -d + depth * j / bays
            k.box(
                "Pier",
                "cement",
                side * (w - 0.48),
                y,
                (low + cap) / 2,
                0.61,
                0.61,
                cap - low,
                0.024,
            )
            if k.lod < 3:
                k.box(
                    "Pier",
                    "cement",
                    side * w * 0.31,
                    y,
                    (low + cap) / 2,
                    0.47,
                    0.58,
                    cap - low,
                    0.025,
                )
        for storey in range(levels - 1):
            z = cap - storey * rise
            if z < start - 0.001:
                break
            k.box("Deck", "cement", centre, 0, z - 0.132, w, depth - 0.52, 0.264, 0.01)
            guard = "cement" if not storey else "aggregate"
            k.box(
                "Guard",
                guard,
                side * (w - 0.135),
                0,
                z + 0.36,
                0.27,
                depth - 0.54,
                1.38,
                0.023,
            )
            k.box("Guard", guard, centre, d - 0.134, z + 0.36, w, 0.268, 1.38, 0.023)
            span = w - core
            k.box(
                "Guard",
                guard,
                side * (core + span / 2),
                -d + 0.182,
                z + 0.36,
                span,
                0.255,
                1.38,
                0.024,
            )
            if k.lod >= 2:
                continue
            count = ceil(span / 1.29)
            for j in range(count):
                x = side * (core + span * (j + 0.5) / count)
                k.box(
                    "Precast",
                    guard,
                    x,
                    -d + 0.042,
                    z + 0.36,
                    span / count - 0.032,
                    0.08,
                    1.355,
                    0.016,
                )
            k.box(
                "Flashing",
                "steel",
                side * (core + span / 2),
                -d + 0.165,
                z + 1.06,
                span,
                0.32,
                0.038,
            )
            for j in range(1, bays):
                y = -d + depth * j / bays
                k.box("Rib", "cement", centre, y, z - 0.373, w, 0.31, 0.22, 0.015)
                if not k.lod:
                    k.box(
                        "Fixture",
                        "cream",
                        side * w * 0.61,
                        y + 0.24,
                        z - 0.32,
                        1.34,
                        0.14,
                        0.09,
                    )
            for j in range(ceil((depth - 5) / 2.64)):
                y = -d + 2.4 + j * 2.64
                k.box(
                    "Stripe",
                    "cream",
                    side * (w - 3.25),
                    y,
                    z + 0.009,
                    5.12,
                    0.094,
                    0.016,
                    0,
                )
                if not k.lod:
                    k.box(
                        "Wheel stop",
                        "cement",
                        side * (w - 1.28),
                        y + 1.32,
                        z + 0.072,
                        0.19,
                        1.78,
                        0.145,
                        0.03,
                    )
