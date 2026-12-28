"""[Street study] Models what grows low under trees: square metres of ivy, and shrubs, each up close
and for a distance. A study tool: nothing in the build reads its output.

    "$WK_PYTHON" tools/street-study/undergrowth.py <shrub_foliage_atlas.png> <streets>/models/undergrowth.glb

Needs Blender's `bpy`. The leaves are mats of the shrub atlas of pcomans/treasure-island (CC BY 4.0),
laid as cards. The player (verge.rs) takes the meshes in the order of their names: first the ivy, then
the shrubs, and of each variant the near one before the far one. No species is claimed: the map says
only that trees grow there. Metres, Z up.
"""
import json, struct, sys, tempfile
from math import cos, sin, sqrt, tau
from pathlib import Path
from random import Random

import bpy
import numpy as np
from mathutils import Vector

# Where the mats lie in the left half of the atlas.
BLOOMING, BROAD, FINE, GLOSSY = (0, .5), (.5, .5), (0, 0), (.5, 0)
# Height, half the width, leaves and hue of each shrub.
SHRUBS = [
    (1.05, .95, FINE, (1., .90, .58)),
    (1.70, 1.15, BROAD, (.62, .76, .52)),
    (.80, 1.10, GLOSSY, (.95, 1., .80)),
    (2.20, 1.05, FINE, (.72, .84, .62)),
]
# The hue of each square metre of ivy: fresh, in shade, turning, and fresh again.
IVY = [(.86, 1., .68), (.76, .88, .76), (1., .96, .62), (.80, .96, .64)]


class Cards:
    """Cards of leaves that make one plant."""

    def __init__(self, heart):
        self.heart = Vector(heart)
        self.points, self.normals, self.uvs, self.colours = [], [], [], []

    def add(self, at, face, wide, high, mat, shade, turn):
        """`shade` is how light it stands, `turn` how far its picture is turned."""
        across = (Vector((1, 0, 0)) if abs(face.z) > .95 else Vector((0, 0, 1))).cross(face).normalized()
        up = face.cross(across)
        u, v = across * cos(turn) + up * sin(turn), up * cos(turn) - across * sin(turn)
        for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            p = at + u * (x * wide / 2) + v * (y * high / 2)
            p.z = max(p.z, .01)
            self.points.append(p)
            # Lit as part of the whole plant, not as a flat card.
            self.normals.append(face.lerp((p - self.heart).normalized(), .75).normalized())
            self.uvs.append((mat[0] + .25 + x * .246, mat[1] + .25 + y * .246))
            self.colours.append((*shade, 1.))

    def build(self, name, leaves):
        n = len(self.points)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], [tuple(range(i, i + 4)) for i in range(0, n, 4)])
        mesh.uv_layers.new(name="leaves").data.foreach_set("uv", np.ravel(self.uvs))
        mesh.color_attributes.new("shade", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.ravel(self.colours))
        mesh.materials.append(leaves)
        mesh.normals_split_custom_set_from_vertices(self.normals)
        bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, mesh))


def ivy(seed, hue, cards, size):
    r = Random(seed)
    plant = Cards((0, 0, -1.2))
    columns = round(sqrt(cards) + .49)
    rows = -(-cards // columns)
    for k in range(cards):
        x = ((k % columns + r.random()) / columns - .5) * 1.05
        y = ((k // columns + r.random()) / rows - .5) * 1.05
        z = .05 + .17 * r.random() ** 1.6
        face = Vector((r.uniform(-.55, .55), r.uniform(-.55, .55), 1)).normalized()
        light = .42 + 1.7 * z + .18 * r.random()
        plant.add(Vector((x, y, z)), face, size * r.uniform(.8, 1.3), size * r.uniform(.8, 1.3),
                  FINE, tuple(min(1., h * light) for h in hue), r.uniform(0, tau))
    return plant


def shrub(seed, high, half, mat, hue, cards, size):
    r = Random(seed)
    plant = Cards((0, 0, high * .3))
    # A few domes run together: middle, radius, height.
    domes = [(0, 0, half * .72, high)]
    for k in range(4):
        a, wide = (k + r.random() * .7) * tau / 4, half * r.uniform(.36, .52)
        domes.append((cos(a) * (half - wide), sin(a) * (half - wide), wide, high * r.uniform(.5, .85)))
    for k in range(cards):
        x, y, wide, tall = domes[0 if k % 3 == 0 else k % len(domes)]
        # Evenly over the dome, from the foot to the top.
        rise, a = (k + .5) / cards, k * 2.39996 + r.random() * .5
        flat = sqrt(1 - rise * rise)
        out = Vector((cos(a) * flat, sin(a) * flat, rise))
        depth = r.uniform(.8, 1.02)
        z = max(size * .3, out.z * tall * depth - size * .18)
        light = (.38 + .62 * (z / high) ** .8) * r.uniform(.85, 1.15) * (.4 + .6 * depth)
        face = Vector((out.x + r.uniform(-.35, .35), out.y + r.uniform(-.35, .35), out.z * .8 + .25)).normalized()
        plant.add(Vector((x + out.x * wide * depth, y + out.y * wide * depth, z)), face, size * r.uniform(.8, 1.3),
                  size * r.uniform(.7, 1.1), mat, tuple(min(1., h * light) for h in hue), r.uniform(-.6, .6))
    return plant


def leaves(atlas, scratch):
    """The material: the atlas' left half, cut out."""
    whole = bpy.data.images.load(str(atlas))
    wide, high = whole.size
    if (wide, high) != (2048, 1024):
        sys.exit(f"{atlas} is {wide} by {high}, not 2048 by 1024")
    texels = np.empty(wide * high * 4, np.float32)
    whole.pixels.foreach_get(texels)
    half = bpy.data.images.new("leaves", wide // 2, high, alpha=True)
    half.pixels.foreach_set(texels.reshape(high, wide, 4)[:, :wide // 2].ravel())
    half.filepath_raw, half.file_format = str(scratch / "leaves.png"), "PNG"
    half.save()
    made = bpy.data.materials.new("leaves")
    made.use_nodes = True
    made.use_backface_culling = False
    nodes, link = made.node_tree.nodes, made.node_tree.links.new
    surface = nodes["Principled BSDF"]
    surface.inputs["Roughness"].default_value = .72
    picture, shade, both, cut = (nodes.new(f"ShaderNode{n}") for n in ("TexImage", "VertexColor", "Mix", "Math"))
    picture.image, shade.layer_name = bpy.data.images.load(half.filepath_raw), "shade"
    both.data_type, both.blend_type, both.inputs["Factor"].default_value = "RGBA", "MULTIPLY", 1
    cut.operation = "ROUND"
    link(picture.outputs["Color"], both.inputs[6])
    link(shade.outputs["Color"], both.inputs[7])
    link(both.outputs[2], surface.inputs["Base Color"])
    link(picture.outputs["Alpha"], cut.inputs[0])
    link(cut.outputs[0], surface.inputs["Alpha"])
    return made


def main():
    if len(sys.argv) != 3:
        sys.exit("usage: undergrowth.py <shrub_foliage_atlas.png> <undergrowth.glb>")
    atlas, out = (Path(a).resolve() for a in sys.argv[1:])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with tempfile.TemporaryDirectory() as scratch:
        made = leaves(atlas, Path(scratch))
        for v in range(4):
            ivy(100 + v, IVY[v], 25, .34).build(f"a-ivy-{v}-a-near", made)
            ivy(100 + v, IVY[v], 7, .66).build(f"a-ivy-{v}-b-far", made)
        for v, kind in enumerate(SHRUBS):
            shrub(200 + v, *kind, 90, .5).build(f"b-shrub-{v}-a-near", made)
            shrub(200 + v, *kind, 22, .95).build(f"b-shrub-{v}-b-far", made)
        bpy.ops.export_scene.gltf(
            filepath=str(out), export_format="GLB", export_yup=True, export_image_format="WEBP",
            export_image_quality=82, export_vertex_color="MATERIAL", export_animations=False,
            export_copyright="Leaves modified from Grand Treasure Island by Philipp Comans, CC BY 4.0")
    data = out.read_bytes()
    length, = struct.unpack_from("<I", data, 12)
    written, rest = json.loads(data[20:20 + length]), data[20 + length:]
    # The player reads a WebP picture as any other, and refuses the extension Blender names for it.
    for texture in written["textures"]:
        texture["source"] = texture.pop("extensions")["EXT_texture_webp"]["source"]
    for used in ("extensionsUsed", "extensionsRequired"):
        left = [e for e in written.pop(used, []) if e != "EXT_texture_webp"]
        if left:
            sys.exit(f"the player does not know {left}")
    text = json.dumps(written, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    out.write_bytes(struct.pack("<4sIIII", b"glTF", 2, 20 + len(text) + len(rest), len(text), 0x4E4F534A) + text + rest)
    names = [m["name"] for m in written["meshes"]]
    if len(names) != 16 or names != sorted(names):
        sys.exit(f"the player needs the 16 meshes in order, not {names}")
    leaf, = written["materials"]
    if leaf.get("alphaMode") != "MASK" or "COLOR_0" not in written["meshes"][0]["primitives"][0]["attributes"]:
        sys.exit(f"the leaves are not cut out, or have no shade: {leaf}")
    for mesh in written["meshes"]:
        print(mesh["name"], written["accessors"][mesh["primitives"][0]["indices"]]["count"] // 3, "triangles")


if __name__ == "__main__":
    main()
