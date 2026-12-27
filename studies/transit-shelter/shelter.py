"""Configurable transit shelter. Metres, Z up, boarding edge towards -Y."""

from dataclasses import dataclass
from math import cos, isfinite, sin, tau

import bpy


@dataclass(frozen=True)
class Shelter:
    length: float = 4.0
    depth: float = 1.8
    bays: int = 3
    panel: int = -1  # left, absent, right
    bench: bool = True
    red: bool = True
    flat: bool = False

    def __post_init__(self):
        if type(self.bays) is not int or self.bays < 2:
            raise ValueError("Need at least two bays")
        if not isfinite(self.length) or not 0.85 <= (self.length - 0.3) / self.bays <= 2:
            raise ValueError("Unsupported span for this bay count")
        if not 1.15 <= self.depth <= 2.4:
            raise ValueError("Unsupported roof depth")
        if type(self.panel) is not int or self.panel not in (-1, 0, 1):
            raise ValueError("End panel must be -1, 0 or 1")
        if type(self.flat) is not bool:
            raise ValueError("Flat must be a boolean")
        if type(self.bench) is not bool or type(self.red) is not bool:
            raise ValueError("Bench and red must be booleans")


def surface(name, hex_color, roughness=0.4, metal=0.0, *, clear=0.0, grain=0.0):
    colour = tuple((n / 255) ** 2.2 for n in bytes.fromhex(hex_color)) + (1.0,)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = colour[:3] + (1 - clear,)
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    bs = nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = colour
    bs.inputs["Roughness"].default_value = roughness
    bs.inputs["Metallic"].default_value = metal
    if grain:
        # Metre-scale coordinates avoid restarting the finish on every plate.
        pos = nodes.new("ShaderNodeNewGeometry")
        pos.location = (-950, 90)
        noise = nodes.new("ShaderNodeTexNoise")
        noise.location = (-740, 90)
        noise.inputs["Scale"].default_value = 17
        noise.inputs["Detail"].default_value = 5
        noise.inputs["Roughness"].default_value = 0.72
        link(pos.outputs["Position"], noise.inputs["Vector"])
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.location = (-470, 120)
        lo, hi = ramp.color_ramp.elements
        lo.position, hi.position = 0.25, 0.62
        lo.color = tuple(c * (1 - grain) for c in colour[:3]) + (1.0,)
        hi.color = colour
        link(noise.outputs["Fac"], ramp.inputs["Fac"])
        link(ramp.outputs[0], bs.inputs["Base Color"])
        bump = nodes.new("ShaderNodeBump")
        bump.location = (-245, -180)
        bump.inputs["Strength"].default_value = 0.24
        bump.inputs["Distance"].default_value = 0.0018
        link(noise.outputs["Fac"], bump.inputs["Height"])
        link(bump.outputs[0], bs.inputs["Normal"])
    if clear:
        # Retain a grazing-angle reflection on the transparent panels.
        transparent = nodes.new("ShaderNodeBsdfTransparent")
        transparent.location = (110, 480)
        transparent.inputs[0].default_value = (0.96, 0.99, 0.985, 1)
        mix = nodes.new("ShaderNodeMixShader")
        mix.location = (360, 410)
        fresnel = nodes.new("ShaderNodeFresnel")
        fresnel.location = (-440, 450)
        value = nodes.new("ShaderNodeMath")
        value.operation = "MULTIPLY_ADD"
        value.location = (-190, 450)
        value.inputs[1].default_value = clear
        value.inputs[2].default_value = 1 - clear
        link(fresnel.outputs[0], value.inputs[0])
        link(value.outputs[0], mix.inputs[0])
        link(transparent.outputs[0], mix.inputs[1])
        link(bs.outputs[0], mix.inputs[2])
        out = nodes.get("Material Output")
        out.location = (600, 410)
        link(mix.outputs[0], out.inputs["Surface"])
    return mat


def finishes():
    return {
        "zinc": surface("Galvanised steel", "b9c3c4", 0.38, 0.64, grain=0.46),
        "trim": surface("Brushed alloy", "e1e3de", 0.29, 0.72, grain=0.20),
        "iron": surface("Gunmetal", "3c484d", 0.47, 0.48, grain=0.34),
        "glass": surface("Safety glass", "8db6b8", 0.16, clear=0.91),
        "frit": surface("Etched glass", "e1ede7", 0.48, clear=0.40),
        "ruby": surface("Red resin", "c31329", 0.23, clear=0.12, grain=0.12),
        "opal": surface("Opal resin", "ebece8", 0.32, clear=0.22, grain=0.11),
        "blue": surface("Vitreous enamel", "103d62", 0.26),
        "white": surface("Porcelain", "faf6eb", 0.5),
        "aqua": surface("Turquoise", "00998f", 0.32),
        "amber": surface("Amber", "f4a32f", 0.32),
    }


class Parts:
    def __init__(self, lod, materials):
        self.group = bpy.data.collections.new(f"LOD {lod}")
        bpy.context.scene.collection.children.link(self.group)
        self.lod, self.mat = lod, materials
        self.shared = {}

    def part(self, name, mat, vertices, faces, at, bevel=0):
        key = (mat, tuple(vertices), tuple(faces))
        if key not in self.shared:
            data = bpy.data.meshes.new(name)
            data.from_pydata(vertices, [], faces)
            data.materials.append(self.mat[mat])
            data.update()
            self.shared[key] = data
        obj = bpy.data.objects.new(name, self.shared[key])
        self.group.objects.link(obj)
        obj.location = at
        if bevel and self.lod == 0:
            mod = obj.modifiers.new("Rolled edge", "BEVEL")
            mod.segments = 3
            mod.width = bevel
            mod.harden_normals = True
            obj.modifiers.new("Normals", "WEIGHTED_NORMAL")
        return obj

    def prism(self, name, mat, at, plan, height, bevel=0):
        n = len(plan)
        vertices = [(x, y, z) for z in (-height / 2, height / 2) for x, y in plan]
        faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
        for i in range(n):
            j = (i + 1) % n
            faces.append((i, j, j + n, i + n))
        return self.part(name, mat, vertices, faces, at, bevel)

    def box(self, name, mat, x, y, z, w, d, h, bevel=0.003):
        u, v = w / 2, d / 2
        return self.prism(
            name, mat, (x, y, z), [(-u, -v), (u, -v), (u, v), (-u, v)], h, min(bevel, min(w, d, h) * 0.4)
        )

    def pin(self, name, mat, x, y, z, r, h, n=8, axis="y"):
        ring = [(r * cos(tau * i / n), r * sin(tau * i / n)) for i in range(n)]
        obj = self.prism(name, mat, (x, y, z), ring, h)
        if axis == "y":
            obj.rotation_euler.x = tau / 4
        if axis == "x":
            obj.rotation_euler.y = tau / 4

    def wave(self, name, mat, span, depth, center_y, period, thickness, lift):
        # Each high point lies between supports. Top and soffit share a profile.
        steps = period * (32, 16, 8, 4)[self.lod]
        vertices, faces = [], []
        for i in range(steps + 1):
            t = i / steps
            z = 2.485 + 0.116 * (1 - cos(tau * period * t)) + lift
            for dy, dz in [
                (-depth / 2, 0),
                (depth / 2, 0),
                (depth / 2, thickness),
                (-depth / 2, thickness),
            ]:
                vertices.append(((t - 0.5) * span, dy, z + dz))
            if i:
                k = i * 4
                for a in range(4):
                    b = (a + 1) % 4
                    faces.append((k - 4 + a, k - 4 + b, k + b, k + a))
        faces += [(3, 2, 1, 0), (k, k + 1, k + 2, k + 3)]
        obj = self.part(name, mat, vertices, faces, (0, center_y, 0))
        if self.lod < 2:
            for f in list(obj.data.polygons)[:-2]:
                f.use_smooth = f.index % 2 == 0
            for edge in obj.data.edges:
                edge.use_edge_sharp = edge.vertices[0] % 4 == edge.vertices[1] % 4


def furniture(k, s, back, gap):
    b = k.box
    width = min(2.25, (s.bays - 1) * gap - 0.24)
    x = -s.panel * gap / 2
    y = back - 0.37
    for side in (-1, 1):
        u = x + side * width * 0.34
        b("Pedestal", "iron", u, y, 0.202, 0.08, 0.27, 0.4, 0.015)
        if k.lod < 2:
            b("Shoe", "zinc", u, y, 0.026, 0.15, 0.35, 0.052)
            b("Seat runner", "iron", u, y, 0.412, 0.09, 0.45, 0.04)
            for i in (-1, 1):
                k.pin("Anchor", "iron", u, y + i * 0.153, 0.059, 0.011, 0.016, 6, "z")
    if k.lod >= 2:
        b("Seat", "zinc", x, y, 0.433, width, 0.44, 0.066)
        return
    for j in range(7):
        v = y + (j - 3) * 0.064
        b("Seat slat", "trim", x, v, 0.445 + 0.0011 * (j - 3) ** 2, width, 0.054, 0.036, 0.009)
        if not k.lod:
            b(
                "Slat channel",
                "iron",
                x,
                v - 0.015,
                0.4634 + 0.0011 * (j - 3) ** 2,
                width - 0.008,
                0.002,
                0.001,
                0,
            )
    for side in (-1, 0, 1):
        u = x + side * (width / 2 - 0.044)
        for j in (-1, 1):
            b("Arm support", "iron", u, y + j * 0.167, 0.555, 0.031, 0.03, 0.219, 0.009)
        b("Arm rest", "iron", u, y, 0.663, 0.044, 0.381, 0.047, 0.018)


def notice_case(k, s, back):
    b = k.box
    x = s.panel * (s.length / 2 - 0.15)
    w = s.depth - 0.53
    y = back - w / 2 - 0.087
    b("Case frame", "iron", x, y, 1.275, 0.142, w, 1.87, 0.025)
    b("Case enamel", "blue", x, y, 1.284, 0.154, w - 0.083, 1.76, 0.012)
    front = y - w / 2 - 0.041
    b("Case stile", "zinc", x, front, 1.185, 0.108, 0.089, 2.37, 0.012)
    if k.lod >= 2:
        return
    b("Case shoe", "iron", x, front, 0.065, 0.123, 0.115, 0.13)
    for side in (-1, 1):
        face = x + side * 0.078
        for j in (-1, 1):
            b("Glazing bead", "trim", face, y + j * (w / 2 - 0.05), 1.27, 0.01, 0.017, 1.78)
        # An original diagram, intentionally independent of real transit information.
        b("Diagram field", "white", face, y, 1.2, 0.004, w - 0.19, 1.32)
        for row, tone in enumerate(["ruby", "aqua", "amber"]):
            a = face + side * (0.004 + 0.003 * row)
            v = y + (row - 1) * 0.19 * w
            b("Line", tone, a, v, 1.23, 0.002, 0.025, 0.94, 0)
            for j in range(5):
                z = 0.83 + 0.202 * j + 0.054 * (row % 2)
                k.pin("Station", "blue", a + side * 0.002, v, z, 0.032, 0.003, 12, "x")
                if not k.lod:
                    k.pin("Interchange", "white", a + side * 0.004, v, z, 0.016, 0.002, 12, "x")
            b("Line key", tone, a, v, 2.007, 0.004, 0.123 * w, 0.071, 0.002)
        for j in (-1, 1):
            b("Connection", "iron", face + side * 0.013, y, 1.23 + j * 0.2, 0.003, 0.38 * w, 0.017, 0)


def build(s, lod, materials=None):
    if type(lod) is not int or lod not in range(4):
        raise ValueError("Specify LOD 0 to 3")
    k = Parts(lod, materials if materials is not None else finishes())
    b = k.box
    length, depth = s.length, s.depth
    back = depth / 2 - 0.19
    gap = (length - 0.3) / s.bays
    resin = "ruby" if s.red else "opal"
    if s.flat:
        b("Canopy", resin, 0, 0, 2.51, length, depth, .052, .012)
        for side in (-1, 1):
            b("Drip trim", "zinc", 0, side * (depth/2-.018), 2.503, length, .036, .099)
            x = side * (length/2-.15)
            b("Post upright", "zinc", x, -back, 1.186, .108, .108, 2.372, .011)
            if s.panel != side:
                b("Safety glass","glass",x,0,1.338,.016,2*back-.1,1.68)
                b("Sill","zinc",x,0,.48,.054,2*back-.10,.05)
    else:
        k.wave("Canopy", resin, length, depth, 0, s.bays, 0.036, 0)
        if lod <= 1:
            for side in (-1, 1):
                k.wave("Hem", resin, length, 0.034, side * (depth / 2 - 0.018), s.bays, 0.056, -0.014)
    for side in (-1, 1):
        y = side * back
        b("Header", "zinc", 0, y, 2.299, length - 0.04, 0.107, 0.16, 0.009)
        if lod <= 1:
            b("Weather strip", "iron", 0, y, 2.382, length - 0.045, 0.116, 0.013)
            b("Flashing", "trim", 0, y - 0.058, 2.23, length - 0.049, 0.013, 0.026)
            b("Recess", "iron", 0, y, 2.217, length - 0.16, 0.055, 0.009)
            for i in range(s.bays):
                b("Diffuser", "opal", gap * (i - (s.bays - 1) / 2), y, 2.211, gap - 0.14, 0.036, 0.008)
    for i in range(s.bays + 1):
        x = (i - s.bays / 2) * gap
        b("Post upright", "zinc", x, back, 1.186, 0.108, 0.108, 2.372, 0.011)
        # The cantilever picks up a trough of the corrugation.
        u = (i / s.bays - 0.5) * (length - 0.12)
        b("Cantilever", "zinc", u, 0, 2.432, 0.084, depth - 0.06, 0.108, 0.007)
        if i < s.bays:
            center = x + gap / 2
            b("Safety glass", "glass", center, back, 1.338, gap - 0.102, 0.016, 1.68)
            if lod < 3:
                for z in (0.48, 2.189):
                    b("Sill", "zinc", center, back, z, gap - 0.10, 0.054, 0.05)
            if lod < 2:
                for z in (1.294, 1.353):
                    b("Visibility band", "frit", center, back - 0.009, z, gap - 0.15, 0.001, 0.017, 0)
                for j in range(9):
                    k.pin(
                        "Frit", "frit", center + gap * (j - 4) * 0.092, back - 0.009, 1.323, 0.009, 0.001, 8
                    )
        if lod >= 2:
            continue
        b("Base plate", "iron", x, back, 0.02, 0.202, 0.196, 0.04)
        b("Scuff guard", "trim", x, back, 0.144, 0.119, 0.119, 0.218, 0.008)
        for side in (-1, 1):
            b("Flange", "trim", x, back + side * 0.058, 1.237, 0.132, 0.014, 2.216)
            b("Rebate", "iron", x, back + side * 0.066, 1.225, 0.029, 0.005, 2.105)
            for z in (0.49, 2.177, 2.342):
                b("Clamp", "zinc", x, back + side * 0.073, z, 0.18, 0.017, 0.123)
            for j in (-1, 1):
                b("Gasket", "iron", x + side * 0.054, back + j * 0.016, 1.325, 0.017, 0.016, 1.69)
                if lod == 0:
                    k.pin(
                        "Foundation bolt",
                        "zinc",
                        x + j * 0.076,
                        back + side * 0.074,
                        0.051,
                        0.015,
                        0.022,
                        6,
                        "z",
                    )
                    for z in (0.458, 0.522, 2.15, 2.21, 2.305, 2.37):
                        k.pin("Washer", "iron", x + j * 0.058, back + side * 0.084, z, 0.019, 0.006, 12)
                        k.pin("Hex nut", "trim", x + j * 0.058, back + side * 0.095, z, 0.014, 0.017, 6)
            b("End bracket", "iron", u, side * back, 2.403, 0.105, 0.156, 0.034)
            if not lod:
                for j in (-1, 1):
                    k.pin("Rivet", "iron", u + j * 0.026, side * (back + 0.057), 2.303, 0.013, 0.021, 8)
    if s.bench:
        furniture(k, s, back, gap)
    if s.panel:
        notice_case(k, s, back)
    return k.group
