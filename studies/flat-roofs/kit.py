import json
import math
import sys
from pathlib import Path

import bpy
from shapely.affinity import rotate
from shapely.geometry import LineString, Point, box
from shapely.geometry.polygon import orient

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools/lib"))
from structure_export import srgb, write_glb

Path("kit").mkdir()
bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(n, c, r=0.75, m=0):
    a = bpy.data.materials.new(n)
    a.diffuse_color = [srgb(v / 255) for v in bytes.fromhex(c)] + [1]
    a.roughness = r
    a.metallic = m
    return a


base = mat("flash", "747977")
cap = mat("coping", "999995", 0.5, 0.35)
rim = mat("edge", "9c9b93")
dark = mat("rubber", "373e42")
white = mat("enamel", "b3b2aa", 0.46, 0.18)
slate = mat("grille", "52595c")
silver = mat("aluminium", "7f8584", 0.42, 0.45)
glass = mat("glazing", "2f3b44", 0.2, 0.32)
milk = mat("diffuser", "c1c2bb", 0.35)
seam = mat("joint", "8f8e87")


def prism(poly, z, h, m):
    if poly.is_empty:
        return
    if poly.geom_type in ("MultiPolygon", "GeometryCollection"):
        for p in poly.geoms:
            prism(p, z, h, m)
        return
    if poly.area < 0.0001:
        return
    xy = list(orient(poly, 1).exterior.coords)[:-1]
    n = len(xy)
    coords = [(x, y, t) for t in [z, z + h] for x, y in xy]
    vs, faces = batches.setdefault(m, ([], []))
    offset = len(vs)
    vs.extend(coords)
    faces.extend(
        tuple(k + offset for k in f)
        for f in [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
        + [(j, (j + 1) % n, (j + 1) % n + n, j + n) for j in range(n)]
    )


def emit(m, vs, faces):
    mesh = bpy.data.meshes.new(m.name)
    mesh.from_pydata(vs, [], faces)
    mesh.materials.append(m)
    mesh.update()
    ob = bpy.data.objects.new(m.name, mesh)
    bpy.context.collection.objects.link(ob)
    ob.rotation_euler.z = math.radians(angle)
    objs.append(ob)


def block(x, y, w, d, z, h, m, rot=0):
    p = box(x - w / 2, y - d / 2, x + w / 2, y + d / 2)
    prism(rotate(p, rot) if rot else p, z, h, m)


def disc(x, y, r, z, h, m):
    prism(Point(x, y).buffer(r, quad_segs=4 if lod == 0 else 2), z, h, m)


def rail(p, width, z, h, m):
    if p.geom_type == "MultiPolygon":
        for piece in p.geoms:
            rail(piece, width, z, h, m)
        return
    for a, b in zip(p.exterior.coords, list(p.exterior.coords)[1:]):
        if math.dist(a, b) > 0.02:
            prism(LineString([a, b]).buffer(width / 2, cap_style="flat"), z, h, m)


def light(x, y, w, d, opaque):
    block(x, y, w + 0.42, d + 0.42, 0.035, 0.065, base)
    block(x, y, w, d, 0.10, 0.31, white)
    block(x, y, w - 0.09, d - 0.09, 0.41, 0.045, dark)
    if opaque:
        block(x, y, w - 0.14, d - 0.14, 0.455, 0.13, milk)
    else:
        block(x, y, w - 0.16, d - 0.16, 0.455, 0.05, glass)
        if lod < 2:
            for j in range(6):
                block(
                    x - w / 2 + 0.08 + (w - 0.16) * j / 5,
                    y,
                    0.044,
                    d - 0.1,
                    0.505,
                    0.058,
                    cap,
                )
            for j in [-1, 1]:
                block(x, y + j * (d / 2 - 0.06), w, 0.05, 0.49, 0.05, silver)


def hvac(x, y, w=1.7, d=1.45):
    block(x, y, w + 0.42, d + 0.42, 0.04, 0.18, slate)
    block(x, y, w, d, 0.22, 0.93, rim)
    if lod > 1:
        return
    block(x, y, w + 0.06, d + 0.06, 1.15, 0.08, white)
    for j in [-1, 1]:
        block(x, y + j * d / 2, w * 0.86, 0.035, 0.37, 0.57, slate)
        if lod == 0:
            for k in range(6):
                block(
                    x,
                    y + j * (d / 2 + 0.024),
                    w * 0.86,
                    0.036,
                    0.4 + 0.096 * k,
                    0.022,
                    silver,
                )
    for i in range(max(1, round(w / 1.65))):
        n = max(1, round(w / 1.65))
        a = x + w * ((i + 0.5) / n - 0.5)
        disc(a, y, 0.54, 1.23, 0.066, silver)
        disc(a, y, 0.47, 1.296, 0.012, dark)
        if lod == 0:
            for j in range(3):
                block(a, y, 0.84, 0.088, 1.31, 0.02, base, j * 60 + 20)
            disc(a, y, 0.105, 1.33, 0.05, cap)


def vent(x, y):
    if lod >= 2:
        return
    block(x, y, 0.74, 0.74, 0.045, 0.037, base)
    disc(x, y, 0.29, 0.04, 0.09, base)
    disc(x, y, 0.123, 0.13, 0.53, silver)
    disc(x, y, 0.18, 0.66, 0.095, slate)
    disc(x, y, 0.21, 0.755, 0.044, cap)


def duct(a, b, w=0.49):
    x, y = [(u + v) / 2 for u, v in zip(a, b)]
    r = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
    block(x, y, math.dist(a, b), w, 0.23, 0.46, silver, r)
    if lod == 0:
        for j in [1, 5]:
            block(
                a[0] + j * (b[0] - a[0]) / 6,
                a[1] + j * (b[1] - a[1]) / 6,
                0.16,
                w + 0.2,
                0.045,
                0.19,
                base,
                r,
            )
        for j in range(1, 6):
            block(
                a[0] + j * (b[0] - a[0]) / 6,
                a[1] + j * (b[1] - a[1]) / 6,
                0.038,
                w + 0.04,
                0.22,
                0.5,
                base,
                r,
            )


angle = 0


def item(k, w, d):
    if k.startswith("rim"):
        block(0, 0, w, 0.165, -0.025, 0.33, rim)
        if lod <= 1:
            block(0, 0, w, 0.204, 0.301, 0.045, cap)
    elif lod == 3:
        block(
            0,
            0,
            w,
            d,
            -0.02,
            2.35 if k.startswith("core") else 0.95 if k.startswith("unit") else 0.37,
            slate if k.startswith("glass") else rim,
        )
    elif k == "vent":
        if lod < 2:
            vent(0, 0)
        else:
            block(0, 0, 0.28, 0.28, 0, 0.7, silver)
    elif k == "extract":
        block(0, 0, 0.75, 0.75, 0, 0.15, slate)
        disc(0, 0, 0.25, 0.14, 0.44, silver)
        disc(0, 0, 0.36, 0.56, 0.14, cap)
    elif k.startswith(("glass", "milk")):
        light(0, 0, w, d, k.startswith("milk"))
    elif k == "hatch":
        block(0, 0, w, d, -0.015, 0.28, slate)
        block(0, 0, w + 0.06, d + 0.06, 0.27, 0.11, cap)
        if lod < 2:
            block(0.4, 0, 0.06, 0.35, 0.38, 0.07, dark)
    elif k.startswith("unit"):
        hvac(0, 0, w, d)
    elif k.startswith("duct"):
        duct((-w / 2, 0), (w / 2, 0))
    elif k.startswith("core"):
        block(0, 0, w, d, -0.02, 2.42, rim)
        block(0, 0, w + 0.16, d + 0.16, 2.4, 0.12, cap)
        if lod < 2:
            block(0, 0, w * 0.65, d * 0.57, 2.52, 0.2, base)
            block(-w * 0.22, -d * 0.5, 1, 0.05, 0.05, 2.12, slate)
            for j in range(5):
                block(w * 0.16, -d * 0.5, 1.2, 0.07, 1.1 + j * 0.14, 0.085, slate)
    else:
        raise ValueError(k)
    if not k.startswith("rim"):
        block(0, 0, min(w, 0.57), min(d, 0.5), -0.028, 0.085, base)


specs = {
    "vent": (0.75, 0.75),
    "extract": (0.75, 0.75),
    "glass": (1.45, 1.14),
    "glasslarge": (2.3, 1.65),
    "milk": (1.45, 1.14),
    "milklarge": (2.3, 1.65),
    "hatch": (1.17, 1.44),
    "unit": (1.7, 1.46),
    "unitlarge": (2.9, 1.46),
    "core": (4, 3),
    "corelarge": (8, 5),
}
specs.update({f"duct{i}": (i, 0.49) for i in [3, 6, 9]})
specs.update({f"rim{i}": (i, 0.21) for i in [1, 2, 4, 8, 16, 32]})
out = {}
for name, (w, d) in specs.items():
    lods = []
    bounds = []
    for lod, reach in enumerate([65, 145, 350, 1500]):
        objs = []
        batches = {}
        item(name, w, d)
        for m, (vs, faces) in batches.items():
            emit(m, vs, faces)
        points = [v for vs, fs in batches.values() for v in vs]
        bounds.extend((x, z, -y) for x, y, z in points)
        file = Path("kit") / f"flatkit-{name}-{lod}.glb"
        lods.append(dict(until_m=reach, **write_glb(file, objs, {})))
        for ob in objs:
            mesh = ob.data
            bpy.data.objects.remove(ob, do_unlink=True)
            bpy.data.meshes.remove(mesh)
    out[name] = {
        "name": "flatkit-" + name,
        "config": {"family": "landmark"},
        "lods": lods,
        "colliders": [],
        "bounds_m": [[f(a) for a in zip(*bounds)] for f in [min, max]],
    }
Path("kit.json").write_text(json.dumps(out))
