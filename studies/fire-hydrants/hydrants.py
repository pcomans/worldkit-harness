"""Model the street's fire hydrants in Blender, save them and export them as library solids.

    $WK_PYTHON studies/fire-hydrants/hydrants.py <asset folder> [preview.png]

Writes <asset folder>/blender/street-objects/fire_hydrant.blend and
<asset folder>/models/street-objects/fire_hydrant.json, which
pipeline/lib/object-models.mjs reads. Metres, Z up, the side that faces the
street toward +Y (-Z in the file, Y up). See README.md for the evidence.
"""

import json
import sys
from math import cos, radians, sin, tau
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

BURY = 0.3
PAINT, CAST = (0.5, 0.0), (0.6, 0.5)
# The painted parts. The build gives each its colour (object-models.mjs
# HYDRANTS), so a form is exported once. These are the Blender file's.
PAINTED = {"body": "e6e4dc", "top": "e6e4dc", "fittings": "e6e4dc"}
TOPS = {"blue": "1f57a4", "red": "b3262b", "black": "24262a"}
LICENSE = """San Francisco's fire hydrants
(c) 2026 Philipp Comans

LICENSE: Creative Commons Attribution 4.0 International (CC BY 4.0)
https://creativecommons.org/licenses/by/4.0/

Copy this line when you use the models:

    3D assets by Philipp Comans (https://worldkit.build), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)
"""


class Model:
    def __init__(self, name, painted=PAINTED):
        self.name = name
        self.group = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(self.group)
        self.mats = {
            **{part: self.surface(part, colour, PAINT) for part, colour in painted.items()},
            "worn": self.surface("worn", "6e4a34", CAST),
        }

    def surface(self, name, colour, finish):
        mat = bpy.data.materials.new(f"{self.name} {name}")
        mat["paint" if name in PAINTED else "colour"] = name if name in PAINTED else f"#{colour}"
        rgb = [int(colour[i : i + 2], 16) / 255 for i in (0, 2, 4)]
        mat.diffuse_color = [c**2.2 for c in rgb] + [1]
        mat.roughness, mat.metallic = finish
        node = mat.node_tree.nodes["Principled BSDF"].inputs
        node["Base Color"].default_value = mat.diffuse_color
        node["Roughness"].default_value, node["Metallic"].default_value = finish
        return mat

    def mesh(self, part, mat, vertices, faces, frame):
        data = bpy.data.meshes.new(part)
        data.from_pydata(vertices, [], faces)
        data.materials.append(self.mats[mat])
        obj = bpy.data.objects.new(f"{self.name} {part}", data)
        obj.matrix_world = frame
        self.group.objects.link(obj)

    def turned(self, part, mat, profile, sides, frame=Matrix(), turn=0.5):
        """A solid turned about Z from (radius, height) steps, closed at both ends."""
        vertices = [
            (r * cos(tau * (i + turn) / sides), r * sin(tau * (i + turn) / sides), z)
            for r, z in profile
            for i in range(sides)
        ]
        faces = [
            (k * sides + i, k * sides + j, (k + 1) * sides + j, (k + 1) * sides + i)
            for k in range(len(profile) - 1)
            for i in range(sides)
            for j in [(i + 1) % sides]
        ]
        last = (len(profile) - 1) * sides
        faces += [tuple(reversed(range(sides))), tuple(range(last, last + sides))]
        self.mesh(part, mat, vertices, faces, frame)

    def chain(self, start, end, sag, r=0.006):
        """The cap's chain, a thin hanging run."""
        start, end = Vector(start), Vector(end)
        steps = 4
        path = [start.lerp(end, t / steps) for t in range(steps + 1)]
        for t, p in enumerate(path):
            u = 2 * t / steps - 1
            p.z -= sag * (1 - u * u)
        vertices = []
        for k, p in enumerate(path):
            along = (path[min(k + 1, steps)] - path[max(k - 1, 0)]).normalized()
            side = along.cross(Vector((0, 0, 1))).normalized()
            other = along.cross(side)
            vertices += [p + r * (cos(tau * i / 3) * side + sin(tau * i / 3) * other) for i in range(3)]
        faces = [
            (3 * k + i, 3 * k + (i + 1) % 3, 3 * k + 3 + (i + 1) % 3, 3 * k + 3 + i)
            for k in range(steps)
            for i in range(3)
        ]
        faces += [(2, 1, 0), (3 * steps, 3 * steps + 1, 3 * steps + 2)]
        self.mesh("chain", "worn", vertices, faces, Matrix())


def outward(angle, height):
    """A frame whose Z points out of the barrel, `angle` degrees clockwise from the street."""
    return (
        Matrix.Translation((0, 0, height))
        @ Matrix.Rotation(radians(-angle), 4, "Z")
        @ Matrix.Rotation(radians(-90), 4, "X")
    )


def low(m):
    """The ordinary hydrant: a slim barrel on a bolted ring above the walk, under a small domed cap."""
    m.turned("pipe", "body", [(0.088, -BURY), (0.088, 0.115)], 14)
    m.turned("ring", "body", [(0.1, 0.105), (0.142, 0.11), (0.146, 0.128), (0.146, 0.158), (0.138, 0.165), (0.1, 0.168)], 18)
    for i in range(6):
        a = tau * (i + 0.5) / 6
        m.turned("bolt", "worn", [(0.013, 0.16), (0.013, 0.184)], 4, Matrix.Translation((0.123 * cos(a), 0.123 * sin(a), 0)))
    m.turned("barrel", "body", [(0.1, 0.16), (0.096, 0.2), (0.096, 0.5), (0.104, 0.56), (0.106, 0.71)], 18)
    m.turned("cap", "top", [(0.106, 0.705), (0.128, 0.712), (0.133, 0.725), (0.133, 0.748), (0.124, 0.764), (0.092, 0.782), (0.045, 0.792)], 20)
    # The big outlet, lower and toward the street, and a smaller one to the left of who looks at it from there.
    for angle, height, r, reach in ((0, 0.5, 0.062, 0.185), (90, 0.615, 0.05, 0.19)):
        at = outward(angle, height)
        m.turned("outlet", "body", [(r, 0.05), (r, reach - 0.05)], 12, at)
        m.turned("cap", "fittings", [(r * 1.22, reach - 0.05), (r * 1.22, reach - 0.026), (r, reach - 0.02), (r * 0.94, reach), (r * 0.5, reach + 0.01)], 12, at)
        m.turned("cap nut", "worn", [(0.018, reach + 0.008), (0.015, reach + 0.042)], 5, at)
    # The valve and its stem on the other side.
    at = outward(-90, 0.615)
    m.turned("valve seat", "body", [(0.05, 0.05), (0.05, 0.13), (0.036, 0.142), (0.032, 0.17)], 10, at)
    m.turned("stem", "worn", [(0.016, 0.168), (0.014, 0.215)], 5, at)
    # The caps' chains.
    m.chain((0.165, 0.035, 0.585), (0.06, 0.09, 0.46), 0.14)
    m.chain((0.03, 0.17, 0.455), (0.07, 0.085, 0.4), 0.06)


def high(m):
    """The high-pressure hydrant: a stout barrel, three capped outlets and a wide stepped bonnet."""
    m.turned(
        "barrel", "body",
        [(0.16, -BURY), (0.16, 0.085), (0.178, 0.095), (0.178, 0.12), (0.158, 0.135), (0.158, 0.585), (0.186, 0.615), (0.2, 0.655)],
        20,
    )
    m.turned(
        "bonnet", "top",
        [(0.2, 0.654), (0.217, 0.668), (0.217, 0.7), (0.205, 0.708), (0.2, 0.732), (0.182, 0.74), (0.168, 0.762), (0.112, 0.815), (0.062, 0.848), (0.048, 0.872), (0.03, 0.876)],
        20,
    )
    m.turned("main nut", "worn", [(0.019, 0.87), (0.017, 0.91)], 5)
    # The outlets' own valves, round the bonnet's shoulder, and the bolt on its rim.
    for angle in (0, 120, 240):
        a = radians(90 - angle)
        at = Matrix.Translation((0.105 * cos(a), 0.105 * sin(a), 0))
        m.turned("valve boss", "top", [(0.03, 0.78), (0.026, 0.846)], 6, at)
        m.turned("valve nut", "worn", [(0.014, 0.844), (0.013, 0.872)], 4, at)
    for angle in (60, 180, 300):
        a = radians(90 - angle)
        at = Matrix.Translation((0.188 * cos(a), 0.188 * sin(a), 0))
        m.turned("rim bolt", "worn", [(0.014, 0.72), (0.014, 0.756)], 4, at)
        # Two outlets look along the street's side, the third to the walk.
        out = outward(angle, 0.5)
        m.turned(
            "outlet", "fittings",
            [(0.062, 0.1), (0.062, 0.178), (0.074, 0.184), (0.074, 0.202), (0.052, 0.21), (0.044, 0.23), (0.024, 0.238)],
            10, out,
        )
        m.turned("cap nut", "worn", [(0.02, 0.236), (0.016, 0.268)], 4, out)
        hang = out @ Vector((0, 0.06, 0.2))
        b = radians(90 - angle - 24)
        m.chain((0.165 * cos(b), 0.165 * sin(b), 0.6), hang, 0.08)


def solid(group):
    """The group's evaluated surfaces: shared vertices in millimetres, triangles by painted part or colour."""
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    positions, index, groups = [], {}, {}
    for raw in sorted(group.objects, key=lambda o: o.name):
        obj = raw.evaluated_get(deps)
        mesh = obj.to_mesh()
        mesh.calc_loop_triangles()
        mat = mesh.materials[0]
        key = "paint" if "paint" in mat else "colour"
        finish = (key, mat[key], round(mat.roughness, 3), round(mat.metallic, 3))
        ids = []
        for v in mesh.vertices:
            x, y, z = obj.matrix_world @ v.co
            point = tuple(round(c, 3) + 0.0 for c in (x, z, -y))
            # Shells that touch stay apart: a corner is shared within one part only.
            ids.append(index.setdefault((raw.name, point), len(index)))
            if len(index) > len(positions):
                positions.append(point)
        out = groups.setdefault(finish, [])
        for t in mesh.loop_triangles:
            corners = [ids[i] for i in t.vertices]
            if len(set(corners)) == 3:
                out.append(corners)
        obj.to_mesh_clear()
    return {
        "positions": positions,
        "groups": [
            {key: value, "roughness": r, "metallic": m, "triangles": t}
            for (key, value, r, m), t in groups.items()
        ],
    }


def side_by_side(models):
    for i, model in enumerate(models):
        for obj in model.group.objects:
            obj.matrix_world = Matrix.Translation((0.62 * ((len(models) - 1) / 2 - i), 0, 0)) @ obj.matrix_world


def preview(path):
    scene = bpy.context.scene
    ground = bpy.data.meshes.new("ground")
    ground.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)])
    scene.collection.objects.link(bpy.data.objects.new("ground", ground))
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = 3.5
    light = bpy.data.objects.new("sun", sun)
    light.rotation_euler = (radians(-48), 0, radians(-35))
    scene.collection.objects.link(light)
    scene.world = bpy.data.worlds.new("sky")
    scene.world.color = (0.5, 0.55, 0.6)
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.location = (0.5, 4.6, 1.9)
    camera.rotation_euler = (Vector((0, 0, 0.42)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.render.resolution_x, scene.render.resolution_y = 1500, 620
    scene.render.filepath = str(Path(path).resolve())
    bpy.ops.render.render(write_still=True)


def main(assets, picture=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    models = [Model("low"), *(Model(f"high {top}", {**PAINTED, "top": colour}) for top, colour in TOPS.items())]
    out = {}
    for model in models:
        form = model.name.split()[0]
        {"low": low, "high": high}[form](model)
        if form not in out:
            out[form] = solid(model.group)
            print(form, sum(len(g["triangles"]) for g in out[form]["groups"]), "triangles")
    path, blend = (Path(assets).resolve() / f"{kind}/street-objects/fire_hydrant.{end}" for kind, end in (("models", "json"), ("blender", "blend")))
    for file in (path, blend):
        file.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"version": 1, "forms": out}, separators=(",", ":")) + "\n")
    side_by_side(models)
    bpy.data.texts.new("LICENSE").write(LICENSE)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True)
    blend.with_suffix(".blend1").unlink(missing_ok=True)
    if picture:
        preview(picture)


if __name__ == "__main__":
    main(*sys.argv[1:])
