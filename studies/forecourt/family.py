"""Blender station family. All sizes in metres. +Z up, +Y into the site."""

import json
import math
from math import cos, pi, sin
from pathlib import Path

import bpy
from mathutils import Matrix

P = Path(__file__).resolve().parent
load = lambda name: json.loads((P / (name + ".json")).read_text())
ART = load("artwork")
DARK = "frame.0"
BLACK = "painted_smooth.11"
WHITE = "painted_smooth.0"
RUBBER = "rubber.1"
SILVER = "metal_sheet.26"
ZINC = "metal_sheet.20"
GOLD = "frame.10"
RED = "frame.11"
GREEN = "frame.8"
WORN = {"metal_sheet.23": "metal_sheet.27", "metal_sheet.25": "metal_sheet.28"}


def pose(x=0, y=0, z=0, a=0):
    return Matrix.Translation((x, y, z)) @ Matrix.Rotation(a, 4, "Z")


class Kit:
    def __init__(self, scene, mats):
        self.scene, self.mat = scene, mats
        self.cache = {}
        self.objects = []
        self.frame = Matrix.Identity(4)

    def put(self, name, data, p, angle=0, bevel=0):
        obj = bpy.data.objects.new(name, data)
        self.scene.collection.objects.link(obj)
        obj.matrix_world = self.frame @ pose(*p, angle)
        # A single chamfer catches the edge light. Millimetre trim is already
        # modelled as separate pieces on every face of every dispenser.
        if bevel > 0.003:
            mod = obj.modifiers.new("Rolled edge", "BEVEL")
            mod.width = bevel
            mod.segments = 1
            mod.harden_normals = True
            mod.limit_method = "ANGLE"
            mod.angle_limit = 0.62
            obj.modifiers.new("Face normals", "WEIGHTED_NORMAL")
        self.objects.append(obj)
        return obj

    def prism(self, name, mat, points, h, p, bevel=0, angle=0):
        n = len(points)
        key = (mat, tuple(map(tuple, points)), h)
        if key not in self.cache:
            g = bpy.data.meshes.new(name)
            verts = [(x, y, z) for z in (-h / 2, h / 2) for x, y in points]
            faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
            for j in range(n):
                k = (j + 1) % n
                faces.append((j, k, n + k, n + j))
            g.from_pydata(verts, [], faces)
            g.materials.append(self.mat[mat])
            g.update()
            self.cache[key] = g
        return self.put(name, self.cache[key], p, angle, bevel)

    def box(self, name, mat, p, size, r=0.003):
        a, b, h = size[0] / 2, size[1] / 2, size[2]
        return self.prism(
            name,
            mat,
            [(-a, -b), (a, -b), (a, b), (-a, b)],
            h,
            p,
            min(r, 0.42 * min(size)),
        )

    def post(self, name, mat, p, r, h):
        ring = [(r * cos(a * pi / 12), r * sin(a * pi / 12)) for a in range(24)]
        o = self.prism(name, mat, ring, h, p, min(0.006, h / 4))
        for f in list(o.data.polygons)[2:]:
            f.use_smooth = True

    def plaque(self, name, mat, points, p, d=0.014, r=0.002):
        area = sum(
            x * v - y * u for (x, y), (u, v) in zip(points, points[1:] + points[:1])
        )
        o = self.prism(name, mat, points if area > 0 else points[::-1], d, p, r)
        o.matrix_world = o.matrix_world @ Matrix.Rotation(pi / 2, 4, "X")

    def badge(self, name, mat, x, y, z, r, d):
        pts = [(r * cos(a * pi / 20), r * sin(a * pi / 20)) for a in range(40)]
        self.plaque(name, mat, pts, (x, y, z), d, min(0.004, d / 4))

    def word(self, brand, mat, x, y, z, h):
        for j, ch in enumerate(brand.upper()):
            path = [
                ((j - 2 + u + 0.15 * v) * h, (v - 0.5) * h) for u, v in ART["type"][ch]
            ]
            self.plaque("Raised " + ch, mat, path, (x, y, z), h * 0.075, h * 0.009)

    def text(self, txt, mat, p, h, screen=False):
        key = ("type", txt, mat, h, screen)
        if key not in self.cache:
            g = bpy.data.curves.new(txt, "FONT")
            g.body = txt
            if screen:
                g.font = self.mat["font"]
            g.align_x = "CENTER"
            g.align_y = "CENTER"
            g.size = h * (1.1 if screen else 1.39)
            # Printed letters and LCD segments are flat. Extruding the tiny
            # glyphs was the largest geometry cost on the close pumps.
            g.resolution_u = 4
            g.materials.append(self.mat[mat])
            self.cache[key] = g
        obj = self.put("Display " + txt, self.cache[key], p)
        obj.matrix_world = obj.matrix_world @ Matrix.Rotation(pi / 2, 4, "X")

    def hose(self):
        points = [
            (0.47, -0.234, 1.926),
            (0.685, -0.252, 1.868),
            (0.78, -0.268, 1.626),
            (0.846, -0.274, 0.694),
            (0.798, -0.297, 0.337),
            (0.679, -0.32, 0.233),
            (0.561, -0.329, 0.309),
            (0.508, -0.334, 0.567),
            (0.481, -0.35, 0.942),
        ]
        if "line" not in self.cache:
            g = bpy.data.curves.new("Hose sweep", "CURVE")
            g.dimensions = "3D"
            g.resolution_u = 4
            g.bevel_depth = 0.021
            g.bevel_resolution = 1
            g.use_fill_caps = True
            path = g.splines.new("BEZIER")
            path.bezier_points.add(len(points) - 1)
            for v, p in zip(path.bezier_points, points):
                v.co = p
                v.handle_left_type = v.handle_right_type = "AUTO"
            g.materials.append(self.mat[RUBBER])
            self.cache["line"] = g
        self.put("Return hose", self.cache["line"], (0, 0, 0))


def controls(k, brand, paint, accent, unit):
    b = k.box
    ink = BLACK if brand == "volt" else WHITE

    def panel(name, mat, x, z, w, h, depth, t=0.012, r=0.004):
        b(name, mat, (x, -depth, z), (w, t, h), r)

    def screen(txt, x, z, h, depth=0.344, c=WHITE):
        k.text(txt, c, (x, -depth, z), h, True)

    def label(txt, x, z, h, depth, c=WHITE):
        k.text(txt, c, (x, -depth, z), h)

    panel("Unit bezel", SILVER, 0, 1.914, 0.246, 0.196, 0.31, 0.022, 0.01)
    panel("Unit number", DARK, 0, 1.914, 0.221, 0.17, 0.324)
    screen(str(unit), -0.030 if unit == 1 else 0, 1.915, 0.132, 0.333)
    for x in (-0.48, 0.48):
        k.badge("Fastener", ZINC, x, -0.308, 1.979, 0.01, 0.008)
    panel("Payment surround", SILVER, 0, 1.377, 0.924, 0.67, 0.27, 0.056, 0.017)
    panel("Payment cover", RUBBER, 0, 1.378, 0.889, 0.625, 0.298, 0.036, 0.015)
    panel("Meter glass", "glass.1", -0.095, 1.425, 0.588, 0.339, 0.322, 0.023, 0.009)
    for lab, z in [("SALE", 1.503), ("GAL", 1.351)]:
        for text, x, w, h in [
            (lab, -0.267, 0.174, 0.043),
            ("0.00", -0.006, 0.298, 0.093),
        ]:
            panel("Readout", DARK, x, z, w, h + 0.023, 0.335, 0.011)
            screen(text, x, z, h)
    panel("Key surround", ZINC, 0.307, 1.464, 0.151, 0.375, 0.325, 0.024, 0.01)
    panel("Key well", BLACK, 0.307, 1.514, 0.124, 0.188, 0.339)
    for row in range(4):
        for col in range(3):
            x, z = 0.307 + (col - 1) * 0.038, 1.578 - row * 0.042
            panel(
                "Key",
                SILVER if row < 3 else [RED, GOLD, GREEN][col],
                x,
                z,
                0.032,
                0.034,
                0.348,
                0.019,
                0.005,
            )
            if row < 3:
                label(str(1 + row * 3 + col), x, z, 0.018, 0.359, BLACK)
    panel("Card throat", RUBBER, 0.307, 1.354, 0.123, 0.068, 0.349, 0.031, 0.009)
    panel("Card slot", SILVER, 0.307, 1.354, 0.102, 0.007, 0.367)
    label("CARD", 0.307, 1.302, 0.016, 0.34, BLACK)
    for i, (num, tone, caption) in enumerate(
        [("87", GOLD, "REGULAR"), ("89", GREEN, "PLUS"), ("91", RED, "PREMIUM")]
    ):
        x = (i - 1) * 0.255
        panel("Grade socket", BLACK, x, 1.157, 0.214, 0.143, 0.317, 0.034, 0.012)
        panel("Grade key", tone, x, 1.157, 0.186, 0.106, 0.341, 0.028, 0.012)
        screen(num, x, 1.157, 0.075, 0.357, BLACK if not i else WHITE)
        label(caption, x, 1.243, 0.019, 0.319)
    panel("Visor", RUBBER, 0, 1.691, 0.96, 0.045, 0.316, 0.166, 0.01)
    panel("Emergency stop", RED, -0.31, 0.96, 0.142, 0.064, 0.301, 0.035)
    label("STOP", -0.31, 0.96, 0.028, 0.321)
    panel("Receipt trim", SILVER, 0, 0.96, 0.29, 0.067, 0.299, 0.03)
    panel("Receipt slot", BLACK, 0, 0.96, 0.246, 0.024, 0.318)
    panel("Accent", accent, 0, 0.819, 0.975, 0.062, 0.28, 0.018)
    k.word(brand, ink, 0, -0.282, 0.58, 0.159)
    for j in range(4):
        z = 0.308 + j * 0.038
        panel("Vent recess", BLACK, 0, z, 0.431, 0.021, 0.277, 0.008)
        panel("Pressed louvre", SILVER, 0, z + 0.008, 0.448, 0.014, 0.286, 0.023)
    for x in (-0.375, 0.375):
        panel("Service catch", SILVER, x, 0.383, 0.062, 0.094, 0.285, 0.023, 0.008)
        k.badge("Lock", ZINC, x, -0.302, 0.383, 0.02, 0.014)
        panel("Keyway", BLACK, x, 0.383, 0.005, 0.025, 0.31, 0.004)
    for j, (x, z, w) in enumerate(
        [
            (-0.42, 0.29, 0.05),
            (0.39, 0.269, 0.08),
            (0.432, 0.51, 0.048),
            (-0.135, 0.753, 0.091),
        ]
    ):
        change = math.sin(unit * 3.14 / 5 + j) * 0.025
        k.plaque(
            "Chipped lip",
            ZINC,
            [
                (0, 0),
                (w * 0.16, -0.004),
                (w * 0.66, 0.002),
                (w, 0.008),
                (w * 0.37, 0.006),
            ],
            (x + change, -0.276, z + change * 0.4),
            0.003,
            0,
        )
    panel("Nozzle cradle", BLACK, 0.465, 1.087, 0.132, 0.407, 0.294, 0.082, 0.023)
    k.hose()
    for j in range(5):
        k.post(
            "Swivel",
            ZINC if j % 2 else RUBBER,
            (0.483, -0.349, 0.905 + j * 0.018),
            0.039,
            0.018,
        )

    def grip(name, tone, pts, d, w, r):
        k.plaque(name, tone, pts, (0, -d, 0), w, r)

    grip(
        "Grip",
        RUBBER,
        [(0.452, 0.963), (0.516, 0.961), (0.57, 1.172), (0.504, 1.195)],
        0.369,
        0.085,
        0.012,
    )
    grip(
        "Trigger frame",
        SILVER,
        [
            (0.383, 1.179),
            (0.397, 1.047),
            (0.49, 1.006),
            (0.492, 1.031),
            (0.418, 1.064),
            (0.404, 1.178),
        ],
        0.379,
        0.04,
        0.004,
    )
    grip(
        "Trigger",
        ZINC,
        [(0.468, 1.172), (0.449, 1.078), (0.47, 1.079), (0.495, 1.164)],
        0.381,
        0.022,
        0.004,
    )
    grip(
        "Nozzle",
        GREEN,
        [
            (0.38, 1.163),
            (0.521, 1.129),
            (0.588, 1.15),
            (0.568, 1.235),
            (0.493, 1.262),
            (0.387, 1.235),
        ],
        0.369,
        0.139,
        0.016,
    )
    k.badge("Pivot", SILVER, 0.421, -0.441, 1.201, 0.014, 0.007)
    for i in range(4):
        panel(
            "Grip rib",
            RUBBER,
            0.467 + i * 0.023,
            1.195 - i * 0.003,
            0.011,
            0.046,
            0.439,
            0.009,
        )
    panel("Hose coupling", ZINC, 0.51, 1.915, 0.09, 0.079, 0.234, 0.081)


def pump(k, base, brand, paint, accent, unit):
    k.frame = base
    for n, m, w, d, a, b, r in [
        ("Plinth", RUBBER, 1.15, 0.64, 0, 0.14, 0.026),
        ("Kick plate", SILVER, 1.095, 0.61, 0.13, 0.254, 0.021),
        ("Service door", WORN.get(paint, paint), 1.035, 0.55, 0.241, 0.9, 0.031),
        ("Waist", DARK, 1.082, 0.58, 0.882, 1.04, 0.021),
        ("Cabinet", ZINC, 1.03, 0.5, 1.029, 1.76, 0.025),
        ("Reveal", BLACK, 1.085, 0.538, 1.749, 1.818, 0.017),
        ("Crown", paint, 1.19, 0.61, 1.801, 2.036, 0.029),
        ("Lip", accent, 1.204, 0.63, 2.029, 2.082, 0.017),
    ]:
        k.box(n, m, (0, 0, (a + b) / 2), (w, d, b - a), r)
    for a in (0, pi):
        k.frame = base @ pose(a=a)
        controls(k, brand, paint, accent, unit)


def canopy(k, base, w, d, h, count, brand, paint, accent, first):
    b = k.box
    if count not in (1, 2, 3, 4) or w / count < 5 or d < 6 or not 3.5 <= h <= 8:
        raise ValueError("Insufficient clearance or invalid canopy controls")
    k.frame = base
    ink = BLACK if brand == "volt" else WHITE
    for n, m, off, bottom, top in [
        ("Soffit", ZINC, -0.085, 0.74, 0.66),
        ("Shadow", DARK, -0.018, 0.66, 0.60),
        ("Stripe", accent, 0.032, 0.60, 0.50),
        ("Fascia", paint, 0, 0.50, 0.065),
        ("Roof cap", WHITE, 0.048, 0.065, 0),
    ]:
        b(
            n,
            m,
            (w / 2, d / 2, h - (bottom + top) / 2),
            (w + off * 2, d + off * 2, bottom - top),
            0.014,
        )
    for i in range(1, int(w / 0.65)):
        b(
            "Panel joint",
            SILVER,
            (w * i / int(w / 0.65), d / 2, h - 0.742),
            (0.014, d - 0.42, 0.016),
        )
    for i, (x, y, L) in enumerate([(0, 0, w), (w, 0, d), (w, d, w), (0, d, d)]):
        k.frame = base @ pose(x, y, h - 0.276, pi / 2 * i)
        c = L * (0.79 if L > 13 else 0.5)
        scale = 0.45 if L > 13 else 0.37
        hub = c - scale * 2.98
        b("Rain channel", BLACK, (L / 2, -0.022, 0.22), (L - 0.15, 0.043, 0.027))
        b("Light strip", WHITE, (L / 2, -0.045, -0.339), (L - 0.11, 0.051, 0.034))
        for j in range(1, math.ceil(L / 1.3)):
            u = 1.3 * j
            if u < L - 0.1 and not hub - 0.55 < u < c + scale * 2.25:
                b("Fascia joint", SILVER, (u, -0.004, -0.01), (0.014, 0.015, 0.41))
        b(
            "Sign tray",
            paint,
            (c, -0.036, 0),
            (scale * 4.37, 0.072, scale * 1.21),
            0.021,
        )
        k.word(brand, ink, c, -0.084, 0, scale)
        for m, r, y0, t in [
            (DARK, 0.495, -0.049, 0.094),
            (WHITE, 0.465, -0.101, 0.031),
            (accent if brand == "volt" else paint, 0.405, -0.131, 0.041),
        ]:
            k.badge("Roundel", m, hub, y0, 0, r, t)
        if brand == "volt":
            k.plaque(
                "Lightning",
                WHITE,
                [((a - 0.5) * 0.63, (b - 0.5) * 0.65) for a, b in ART["bolt"]],
                (hub, -0.166, 0),
                0.035,
                0.003,
            )
        else:
            for off in (-0.11, 0.11):
                k.plaque(
                    "Slash",
                    WHITE,
                    [(-0.185, -0.25), (-0.045, -0.25), (0.185, 0.25), (0.045, 0.25)],
                    (hub + off, -0.166, 0),
                    0.035,
                )
    half = min(3.65, d / 2 - 0.45)
    for i in range(count):
        x = w * (i + 0.5) / count
        island = base @ pose(x, d / 2, 0)
        k.frame = island
        b("Beam", WHITE, (0, 0, h - 0.796), (0.45, d - 0.3, 0.14), 0.018)
        for side in (-1, 1):
            for row in (-1, 1):
                u, v = min(w / count * 0.29, 2.25) * side, row * d * 0.28
                for m, a, c, z in [
                    (DARK, 0.62, 0.42, 0.763),
                    (WHITE, 0.56, 0.36, 0.791),
                    ("painted_smooth.1", 0.48, 0.28, 0.805),
                ]:
                    b("Lamp", m, (u, v, h - z), (a, c, 0.032), 0.009)
        for m, a, l, z, t in [
            ("exposed_concrete.2", 0.62, half, 0.052, 0.104),
            (SILVER, 0.63, half + 0.008, 0.106, 0.031),
            ("exposed_concrete.1", 0.596, half - 0.03, 0.12, 0.02),
        ]:
            k.prism(
                "Island",
                m,
                [
                    (-a, -l + 0.19),
                    (-a + 0.19, -l),
                    (a - 0.19, -l),
                    (a, -l + 0.19),
                    (a, l - 0.19),
                    (a - 0.19, l),
                    (-a + 0.19, l),
                    (-a, l - 0.19),
                ],
                t,
                (0, 0, z),
                0.005,
            )
        for m, a, c, lo, hi in [
            (ZINC, 0.53, 0.56, 0.13, h - 0.85),
            (BLACK, 0.6, 0.63, 0.13, 0.4),
            (paint, 0.55, 0.59, 0.415, 0.545),
            (WHITE, 0.73, 0.82, h - 1.05, h - 0.87),
        ]:
            b("Column", m, (0, 0, (lo + hi) / 2), (a, c, hi - lo), 0.014)
        for sign in (-1, 1):
            for side in (-1, 1):
                for m, r, z, t in [
                    (SILVER, 0.113, 0.17, 0.08),
                    ("metal_sheet.27", 0.078, 0.615, 0.841),
                    (RUBBER, 0.08, 0.85, 0.082),
                    (SILVER, 0.082, 1.046, 0.055),
                ]:
                    k.post("Bollard", m, (side * 0.425, sign * (half - 0.255), z), r, t)
        if h > 4.03:
            y = -half + 1.25
            for u in [-0.16, 0.16]:
                b("Hanger", SILVER, (u, y, h - 0.995), (0.043, 0.043, 0.303))
            for sign in (-1, 1):
                k.frame = island @ pose(0, y, h - 1.47, 0 if sign > 0 else pi)
                if sign > 0:
                    b("Tariff", DARK, (0, 0, 0), (1.18, 0.148, 0.705), 0.02)
                b("Tariff trim", paint, (0, -0.071, -0.3), (1.195, 0.036, 0.11))
                for j, price in enumerate(["4.59", "4.89"]):
                    z = 0.186 - 0.281 * j
                    b(
                        "Grade",
                        GREEN if j == 0 else GOLD,
                        (-0.402, -0.079, z),
                        (0.24, 0.028, 0.199),
                    )
                    k.text(
                        "REG" if j == 0 else "PLUS",
                        WHITE if not j else BLACK,
                        (-0.402, -0.095, z),
                        0.074,
                    )
                    k.text(price, WHITE, (0.136, -0.079, z), 0.23, True)
        for j, sign in enumerate((-1, 1)):
            pump(
                k,
                island @ pose(0, sign * (half - 1.25), 0.13, pi / 2),
                brand,
                paint,
                accent,
                first + i * 2 + j,
            )
