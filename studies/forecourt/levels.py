from math import cos, sin, tau

import bpy
from family import DARK, WHITE, ZINC, Kit, canopy, pose

roof = {"Soffit", "Shadow", "Stripe", "Fascia", "Roof cap", "Beam", "Tariff", "Hanger"}
street = {
    "Lamp",
    "Tariff trim",
    "Grade",
    "Sign tray",
    "Lightning",
    "Slash",
    "Plinth",
    "Kick plate",
    "Service door",
    "Waist",
    "Cabinet",
    "Reveal",
    "Crown",
    "Lip",
    "Payment cover",
    "Visor",
    "Grade key",
    "Accent",
    "Unit number",
    "Readout",
}


def reduce(s, m, original, level):
    parts = []

    def put(data):
        obj = bpy.data.objects.new(name, data)
        s.collection.objects.link(obj)
        obj.matrix_world = source.matrix_world.copy()
        parts.append(obj)

    def mesh(verts, faces, material=None):
        data = bpy.data.meshes.new(name)
        data.from_pydata(verts, [], faces)
        data.materials.append(material or mat)
        data.update()
        put(data)

    def plate(n=0):
        if n:
            r = source.bound_box[6][0]
            z = source.bound_box[6][2]
            points = [(r * cos(tau * j / n), r * sin(tau * j / n), z) for j in range(n)]
        else:
            points = [data.vertices[j].co[:] for j in data.polygons[1].vertices]
        mesh(points, [list(range(len(points)))])

    def block(lo, hi, w, d, material=None, sides=4):
        if sides == 4:
            pts = [(-w, -d), (w, -d), (w, d), (-w, d)]
        else:
            pts = [
                (w * cos(tau * j / sides), d * sin(tau * j / sides))
                for j in range(sides)
            ]
        n = len(pts)
        mesh(
            [(a, b, h) for h in (lo, hi) for a, b in pts],
            [list(reversed(range(n))), list(range(n, 2 * n))]
            + [(j, (j + 1) % n, (j + 1) % n + n, j + n) for j in range(n)],
            material,
        )

    for source in original:
        name = source.name.split(".")[0]
        data = source.data
        mat = data.materials[0]
        if level == 1:
            if name in {
                "Lock",
                "Keyway",
                "Fastener",
                "Grip rib",
                "Swivel",
                "Pivot",
                "Chipped lip",
            }:
                continue
            if source.type == "FONT":
                if data.font != m["font"]:
                    continue
                data = data.copy()
                data.extrude = 0
            elif source.type == "CURVE":
                data = data.copy()
                data.resolution_u = 2
                data.bevel_resolution = 1
            put(data)
            continue
        if source.type != "MESH":
            continue
        x, y, z = source.bound_box[6]
        if level == 3 and name in {"Tariff", "Hanger"}:
            continue
        if name in roof:
            put(data)
        elif name == "Island" and mat == m["exposed_concrete.2"]:
            block(-z, 0.13 - z, x, y)
        elif name == "Column" and (level == 2 or mat == m[ZINC]):
            put(data)
        elif name == "Roundel":
            if level == 2:
                plate(10)
            elif x < 0.44 or mat == m[WHITE]:
                plate(8)
        elif level == 3:
            if name == "Plinth":
                block(-0.07, 0.172, 0.53, 0.285)
            elif name == "Service door":
                block(0.242 - 0.5705, 0.882 - 0.5705, 0.53, 0.285)
            elif name == "Cabinet":
                block(0.88 - 1.3945, 1.80 - 1.3945, 0.53, 0.288, m[DARK])
            elif name == "Crown":
                block(-0.1175, 0.1635, 0.595, 0.305)
        elif name.startswith("Raised ") and source.location.z > 3:
            plate()
        elif name == "Bollard" and z > 0.3:
            block(-0.485, 0.46, x, y, sides=6)
        elif name in (
            "Grade",
            "Tariff trim",
            "Grade key",
            "Readout",
            "Accent",
            "Unit number",
            "Payment cover",
        ):
            # Front of a dispenser panel faces local -Y.
            mesh([(-x, -y, -z), (x, -y, -z), (x, -y, z), (-x, -y, z)], [(0, 1, 2, 3)])
        elif name == "Lamp":
            if mat == m[WHITE]:
                mesh(
                    [(-x, -y, -z), (-x, y, -z), (x, y, -z), (x, -y, -z)], [(0, 1, 2, 3)]
                )
        elif name in street:
            put(data)
    return parts


def levels(scene, mats, width, depth, height, islands, brand, paint, accent):
    if brand not in {"volt", "flux"}:
        raise ValueError("Unknown brand")
    k = Kit(scene, mats)
    canopy(
        k,
        pose(-width / 2, -depth / 2),
        width,
        depth,
        height,
        islands,
        brand,
        paint,
        accent,
        1,
    )
    bpy.context.view_layer.update()
    return [k.objects] + [reduce(scene, mats, k.objects, i) for i in (1, 2, 3)]
