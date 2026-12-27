"""Curbside Blender families. The curb is parallel to X, the road is at -Y."""

from math import ceil, cos, isfinite, sin, tau
from random import Random

import bpy
from mathutils import Matrix, Vector
from shelter import Parts, surface


def finishes():
    return {
        "cement": surface("exposed_concrete.1", "aca9a2", 0.9),
        "aggregate": surface("exposed_concrete.3", "cdbba8", 0.89),
        "ochre": surface("Safety tile", "e2aa2e", 0.68),
        "amber": surface("Raised gum", "f1c34b", 0.71),
        "steel": surface("metal_sheet.26", "a9adaf", 0.43, 0.6),
        "ash": surface("finish.wood", "8b735a", 0.85),
        "iron": surface("Powder coat", "384147", 0.58, 0.32),
        "tire": surface("Rubber", "242329", 0.78),
        "cream": surface("Porcelain enamel", "eae9df", 0.37, 0.14),
        "ink": surface("Ink LCD", "11212a", 0.21),
        "aqua": surface("Jade", "12c3ac", 0.26),
        "rose": surface("Berry", "dd2868", 0.4),
        "blue": surface("Cobalt glaze", "2c85cd", 0.33, 0.16),
        "leaf": surface("Laurel", "507432", 0.65),
        "tip": surface("New growth", "92aa43", 0.62),
        "plank": surface("Charcoal stain", "485454", 0.76),
        "plum": surface("Cordyline", "9b4855", 0.6),
        "shadow": surface("Evergreen", "2f512b", 0.7),
    }


class Furniture(Parts):
    def on_grade(self, grade):
        """Rise per metre of frontage. Preserve verticals and all shared mesh data."""
        if not isfinite(grade):
            raise ValueError("Expected a finite grade")
        if grade == 0:
            return
        # The parent space can shear. A local location/rotation/scale cannot.
        frame = bpy.data.objects.new("Curb frame", None)
        bpy.context.scene.collection.objects.link(frame)
        slope = Matrix.Identity(4)
        slope[2][0] = grade
        for obj in self.group.objects:
            obj.parent = frame
            obj.matrix_parent_inverse = slope

    def rod(self, name, mat, a, b, r, sides=6):
        direction = Vector(b) - Vector(a)
        ring = [
            (r * cos(tau * i / sides), r * sin(tau * i / sides)) for i in range(sides)
        ]
        obj = self.prism(name, mat, (Vector(a) + Vector(b)) / 2, ring, direction.length)
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = direction.to_track_quat("Z", "Y")

    def wheel(self, x, y):
        count = (24, 14, 8)[self.lod]
        # Revolve the tyre section about the axle, leaving real daylight between spokes.
        section = [(-0.024, 0.29), (0.024, 0.29), (0.024, 0.34), (-0.024, 0.34)]
        if self.lod == 0:
            section = [
                (-0.023, 0.29),
                (0.023, 0.29),
                (0.029, 0.319),
                (0.013, 0.34),
                (-0.013, 0.34),
                (-0.029, 0.319),
            ]
        verts, faces = [], []
        n = len(section)
        for i in range(count):
            t = tau * i / count
            for j, (u, r) in enumerate(section):
                verts.append((u, r * cos(t), r * sin(t)))
                k = (j + 1) % n
                a = i * n
                b = ((i + 1) % count) * n
                faces.append((a + j, a + k, b + k, b + j))
        self.part("Tyre", "tire", verts, faces, (x, y, 0.34))
        if not self.lod:
            self.pin("Hub", "steel", x, y, 0.34, 0.047, 0.125, 12, "x")
            for i in range(14):
                t = tau * i / 14
                self.rod(
                    "Spoke",
                    "steel",
                    (x + (-1) ** i * 0.033, y, 0.34),
                    (x, y + 0.3 * cos(t), 0.34 + 0.3 * sin(t)),
                    0.003,
                    3,
                )

    def cycle(self, x):
        if self.lod == 3:
            self.box("Cycle", "cream", x, 0, 0.58, 0.15, 1.51, 0.47)
            return
        for y in (-0.56, 0.56):
            self.wheel(x, y)
        for a, b, r in [
            ((-0.56, 0.34), (0, 0.32), 0.064),
            ((0, 0.32), (0.38, 0.86), 0.071),
            ((0, 0.32), (-0.19, 0.89), 0.036),
            ((0.56, 0.34), (0.32, 1.02), 0.038),
        ]:
            self.rod("Frame", "cream", (x, *a), (x, *b), r, 8 if self.lod == 0 else 5)
        self.box("Saddle", "tire", x, -0.18, 0.92, 0.2, 0.265, 0.068, 0.03)
        self.box("Basket", "iron", x, 0.61, 0.835, 0.4, 0.32, 0.168, 0.029)
        self.rod("Bars", "steel", (x - 0.29, 0.32, 1.02), (x + 0.29, 0.32, 1.02), 0.024)
        # Rear wheel skirt, with a curved upper edge.
        arc = [(0.36 * cos(i * tau / 24), 0.36 * sin(i * tau / 24)) for i in range(13)]
        guard = self.prism("Skirt", "cream", (x, -0.56, 0.34), arc, 0.092)
        guard.rotation_euler = (tau / 4, 0, tau / 4)
        if self.lod == 2:
            return
        self.rod("Carrier", "steel", (x, 0.395, 0.80), (x, 0.67, 0.774), 0.018)
        self.rod(
            "Dock coupling", "iron", (x, 0.48, 0.58), (x + 0.22, 0.56, 0.58), 0.026
        )
        for side in (-1, 1):
            self.pin("Grip", "tire", x + side * 0.251, 0.32, 1.02, 0.026, 0.132, 8, "x")
            self.pin(
                "Flash", "rose", x + side * 0.048, -0.555, 0.523, 0.068, 0.006, 8, "x"
            )
            self.rod(
                "Rear stay",
                "iron",
                (x + side * 0.059, -0.56, 0.34),
                (x + side * 0.032, -0.13, 0.71),
                0.013,
            )
            if not self.lod:
                self.rod(
                    "Crank",
                    "iron",
                    (x + side * 0.09, 0, 0.32),
                    (x + side * 0.09, 0.085 * side, 0.32 + 0.15 * side),
                    0.019,
                )
                self.box(
                    "Pedal",
                    "tire",
                    x + side * 0.135,
                    0.085 * side,
                    0.32 + 0.15 * side,
                    0.12,
                    0.085,
                    0.022,
                    0,
                )
                self.pin(
                    "Reflector", "rose", x + side * 0.05, -0.899, 0.388, 0.026, 0.018
                )
        if not self.lod:
            self.pin("Axle", "steel", x, 0, 0.32, 0.095, 0.15, 14, "x")
            self.box("Basket liner", "tire", x, 0.61, 0.92, 0.37, 0.29, 0.004, 0)
            self.box("Display", "cream", x, 0.296, 1.049, 0.116, 0.065, 0.099, 0.013)
            self.box("LCD", "ink", x, 0.26, 1.053, 0.088, 0.009, 0.068, 0)
            for i in range(7):
                self.box(
                    "Basket grille",
                    "steel",
                    x + 0.05 * (i - 3),
                    0.448,
                    0.84,
                    0.008,
                    0.009,
                    0.116,
                    0,
                )


def dock(p, width, depth, count, occupied, seed, pitch):
    if not (
        type(count) is int
        and 2 <= count
        and type(occupied) is int
        and 0 <= occupied <= count
        and 0.72 <= pitch <= 1.25
        and count * pitch + 1.3 <= width
        and depth >= 2.05
    ):
        raise ValueError("Dock spacing, row length, occupancy or cycle clearance")
    row = count * pitch
    slots = Random(seed).sample(range(count), occupied)
    p.box("Base plate", "steel", -0.34, 0.62, 0.022, row, 0.68, 0.044, 0)
    for i in range(count):
        x = -0.34 + (i + 0.5) * pitch - row / 2
        if p.lod < 2:
            side = [
                (-0.19, 0),
                (0.19, 0),
                (0.162, 0.18),
                (0.045, 0.74),
                (-0.18, 0.74),
                (-0.115, 0.34),
            ]
            obj = p.prism("Lock", "iron", (x, 0.66, 0.044), side, 0.159)
            obj.rotation_euler = (tau / 4, 0, tau / 4)
            p.box("Reader", "steel", x, 0.594, 0.8, 0.197, 0.29, 0.058, 0.013)
            p.box("Latch", "tire", x, 0.49, 0.677, 0.109, 0.09, 0.213, 0)
            if not p.lod:
                p.box("RF pad", "ink", x, 0.542, 0.831, 0.115, 0.13, 0.006, 0)
                p.box(
                    "Status",
                    "aqua" if i in slots else "rose",
                    x,
                    0.445,
                    0.792,
                    0.057,
                    0.01,
                    0.013,
                    0,
                )
                for s in (-1, 1):
                    p.pin(
                        "Stud",
                        "iron",
                        x + s * 0.115,
                        0.531,
                        0.052,
                        0.017,
                        0.019,
                        6,
                        "z",
                    )
        else:
            p.box("Lock", "iron", x, 0.66, 0.42, 0.17, 0.27, 0.82)
        if i in slots:
            p.cycle(x - 0.28)
    x = row / 2 + 0.12
    p.box("Terminal", "iron", x, 0.61, 0.915, 0.46, 0.245, 1.83, 0.024)
    if p.lod < 3:
        p.box("Map case", "steel", x, 0.476, 1.32, 0.416, 0.033, 0.81, 0.009)
        p.box("Screen", "ink", x, 0.45, 1.42, 0.35, 0.031, 0.44, 0.014)
        p.box("Tap strip", "aqua", x, 0.45, 1.122, 0.26, 0.03, 0.045, 0)
    if p.lod < 2:
        for s in (-1, 1):
            for y in (-0.9, 0.8):
                x = s * (width / 2 - 0.14)
                p.pin("Flexible post", "cream", x, y, 0.43, 0.043, 0.86, 9, "z")
                p.pin("Foot", "iron", x, y, 0.022, 0.11, 0.044, 9, "z")
                for z in (0.64, 0.73):
                    p.pin("Band", "steel", x, y, z, 0.044, 0.035, 9, "z")


def shrub(p, rng, x, y, z, h, low=False):
    if p.lod >= 2:
        p.pin("Crown", "leaf", x, y, z + h * 0.46, 0.256, h * 0.94, 6, "z")
        return
    p.rod("Stem", "shadow", (x, y, z), (x, y, z + 0.8 * h), 0.035)
    # Folded, arching blades. A separate underside is visible looking up.
    blades = 16 if low else 44
    for i in range(blades if not p.lod else blades // 3):
        angle = i * 2.4 + rng.random() * 0.3
        u, v = cos(angle), sin(angle)
        spread = rng.uniform(0.1, 0.26 if low else 0.4)
        root = rng.uniform(0.03, 0.4) * h
        arch = root + h * rng.uniform(0.26, 0.59)
        reach = arch + (0.23 - spread) * 1.6
        w = rng.uniform(0.04, 0.09) if low else rng.uniform(0.055, 0.14)
        verts = [
            (0, 0, root),
            (0.51 * spread * u - v * w, 0.51 * spread * v + u * w, arch),
            (0.51 * spread * u, 0.51 * spread * v, arch + 0.04),
            (0.51 * spread * u + v * w, 0.51 * spread * v - u * w, arch),
            (spread * u, spread * v, reach),
        ]
        faces = [(0, 2, 1), (0, 3, 2), (1, 2, 4), (2, 3, 4)]
        p.part(
            "Leaf",
            rng.choice(
                ["plum", "tip", "shadow"] if low else ["tip", "leaf", "leaf", "shadow"]
            ),
            verts,
            faces + [f[::-1] for f in faces],
            (x, y, z),
        )


def parklet(p, width, depth, tables, seed):
    if not (
        type(tables) is int
        and tables > 0
        and (width - 0.84) / tables >= 2.45
        and depth >= 2.3
    ):
        raise ValueError(
            "Insufficient room for a table, two seats and a sidewalk entrance"
        )
    pitch = (width - 0.84) / tables
    y = 0.02
    rail = -depth / 2 + 0.22
    p.box("Deck", "ash", 0, 0, 0.066, width, depth, 0.132, 0)
    if not p.lod:
        for i in range(1, round(width / 0.18)):
            p.box(
                "Joint", "iron", i * 0.18 - width / 2, 0, 0.132, 0.006, depth, 0.003, 0
            )
    for s in (-1, 1):
        p.box("End rail", "iron", s * (width / 2 - 0.08), 0, 0.54, 0.124, depth, 0.82)
    rng = Random(seed)
    if p.lod == 3:
        p.box("Front", "iron", 0, rail, 0.55, width, 0.23, 0.86)
        for i in range(tables + 1):
            x = (i - tables / 2) * pitch
            p.box("Greenery", "leaf", x, rail, 1.37, 0.83, 0.47, 0.78)
            if i < tables:
                p.box("Table", "blue", x + pitch / 2, 0.02, 0.86, 0.72, 0.69, 0.081)
        return
    for i in range(tables + 1):
        x = (i - tables / 2) * pitch
        p.box("Trough", "iron", x, rail, 0.561, 0.78, 0.42, 0.858, 0.017)
        if p.lod < 2:
            p.box("Lip", "steel", x, rail, 0.99, 0.799, 0.436, 0.032, 0)
            p.box("Soil", "tire", x, rail, 1.01, 0.748, 0.39, 0.032, 0)
        for s in (-1, 1):
            leaves = Random(seed + 3 * i + s)
            shrub(p, leaves, x + s * 0.174, rail, 1.02, rng.uniform(0.71, 1.34))
            if p.lod < 2:
                shrub(p, leaves, x + s * 0.225, rail - 0.145, 1.02, 0.33, low=True)
        if i == tables:
            break
        x += pitch / 2
        p.box("Road rail", "iron", x, rail, 0.608, pitch - 0.78, 0.118, 0.67, 0)
        if p.lod < 2:
            for j in range(5):
                p.box(
                    "Slat",
                    "plank",
                    x,
                    rail - 0.078,
                    0.344 + 0.132 * j,
                    pitch - 0.79,
                    0.049,
                    0.115,
                    0,
                )
            p.box(
                "Capping", "steel", x, rail, 0.951, pitch - 0.788, 0.156, 0.028, 0.006
            )
        y = rng.uniform(-0.145, 0.17)
        p.pin("Table", "blue", x, y, 0.875, 0.369, 0.05, (32, 16, 10, 6)[p.lod], "z")
        p.pin("Pedestal", "iron", x, y, 0.49, 0.048, 0.72, 8, "z")
        if p.lod < 2:
            p.pin("Table foot", "iron", x, y, 0.154, 0.213, 0.045, 12, "z")
        for s in (-1, 1):
            cx = x + s * 0.699
            p.box("Seat", "cream", cx, y, 0.571, 0.397, 0.403, 0.055, 0.021)
            if p.lod >= 2:
                p.box("Chair", "cream", cx + s * 0.18, y, 0.543, 0.05, 0.38, 0.812)
                continue
            for v in (-0.164, 0.164):
                for u in (-1, 1):
                    p.rod(
                        "Leg",
                        "steel",
                        (cx + 0.19 * u, y + v, 0.132),
                        (cx + 0.14 * u, y + v, 0.55),
                        0.015,
                    )
                p.rod(
                    "Back",
                    "steel",
                    (cx + s * 0.14, y + v, 0.55),
                    (cx + s * 0.2, y + v, 0.973),
                    0.016,
                )
            for z in (0.825, 0.929):
                p.box(
                    "Backrest",
                    "cream",
                    cx + s * (0.14 + 0.14 * (z - 0.55)),
                    y,
                    z,
                    0.038,
                    0.39,
                    0.073,
                    0.009,
                )


def island(k, width, depth, height, ramp):
    """Board along -Y. At -X the slab slopes to the marked crossing."""
    if not (0 < height < ramp < width - 1 and depth > 1):
        raise ValueError("Invalid boarding island section")

    b = k.box
    start = -width / 2 + ramp
    span = width - ramp
    lip = -depth / 2
    # Bury the skirt below the grade so the outer face reaches uneven asphalt.
    base = -0.23
    bays = ceil(span / 2.5)
    pitch = span / bays
    # A short collision box per panel follows the longitudinal grade.
    count = bays if k.lod < 2 else 1
    for i in range(count):
        x = start + (i + 0.5) * span / count
        b(
            "Platform",
            "cement",
            x,
            0,
            (base + height) / 2,
            span / count,
            depth,
            height - base,
            0.009,
        )
    # Use a wedge at every distance. Keep the curb wall at the sides.
    profile = [(-width / 2, base), (start, base), (start, height), (-width / 2, 0)]
    verts = [(x, y, z) for y in (lip, -lip) for x, z in profile]
    faces = [(0, 1, 2, 3), (7, 6, 5, 4)]
    faces += [(j, j + 4, (j + 1) % 4 + 4, (j + 1) % 4) for j in range(4)]
    k.part("Ramp", "cement", verts, faces, (0, 0, 0))
    if k.lod == 3:
        return
    b("Warning strip", "ochre", ramp / 2, lip + 0.24, height + 0.003, span, 0.38, 0.006)
    b("Crossing", "ochre", start + 0.31, 0.20, height + 0.003, 0.6, depth - 0.52, 0.006)
    if k.lod == 2:
        return
    for i in range(1, bays):
        x = start + i * pitch
        b("Joint", "plank", x, 0, height + 0.001, 0.012, depth, 0.003, 0)
        b("Saw cut", "plank", x, lip, height / 2, 0.011, 0.003, height, 0)
    for offset in (0.05, 0.43):
        b(
            "Border",
            "tire",
            ramp / 2,
            lip + offset,
            height + 0.005,
            span,
            0.014,
            0.005,
            0,
        )
    if k.lod:
        return
    for i in range(1, ceil(span / 0.6)):
        b(
            "Tile seam",
            "plank",
            start + i * 0.6,
            lip + 0.24,
            height + 0.007,
            0.004,
            0.38,
            0.002,
            0,
        )
    # Truncated domes at the pedestrian entrance.
    for i in range(10):
        for j in range(int((depth - 0.52) / 0.06)):
            k.pin(
                "Stud",
                "amber",
                start + i * 0.06 + 0.04,
                lip + 0.49 + j * 0.06,
                height + 0.008,
                0.014,
                0.006,
                6,
                "z",
            )
