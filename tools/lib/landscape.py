"""Author horizontal planting and paving faces with asset anchors in Blender."""
import math
import bpy
from mathutils import Vector


def surface(cover, corners, evidence):
    """One open ring in Blender world coordinates. Keep it outside build(level)."""
    mesh = bpy.data.meshes.new(cover)
    mesh.from_pydata(corners, [], [list(range(len(corners)))])
    mesh.update()
    obj = bpy.data.objects.new(cover, mesh)
    bpy.context.collection.objects.link(obj)
    obj["cover"] = cover
    obj["ev"] = evidence
    return obj


def anchor(deck, kind, variant, at, heading_deg, *, model=None, scale=1):
    """An editable child Empty. Coordinates and clockwise heading are deck-local."""
    obj = bpy.data.objects.new(variant, None)
    bpy.context.collection.objects.link(obj)
    obj.parent = deck
    obj.location = at
    obj.rotation_euler.z = -math.radians(heading_deg)
    obj.scale = (scale,) * 3
    obj["kind"] = kind
    obj["variant"] = variant
    if model is not None:
        obj["model"] = model
    obj.empty_display_type = "SINGLE_ARROW"
    return obj


def export_landscape(decks, move):
    """Use evaluated world transforms, including the landmark's origin shift."""
    decks = list(decks)
    bpy.context.view_layer.update()
    result = []
    for deck in decks:
        if deck.type != "MESH" or len(deck.data.polygons) != 1 or deck.modifiers:
            raise ValueError(f"{deck.name}: expected one unmodified planting or paving face")
        verts = [deck.matrix_world @ deck.data.vertices[i].co + Vector(move) for i in deck.data.polygons[0].vertices]
        z = verts[0].z
        if any(abs(p.z - z) > .001 for p in verts):
            raise ValueError(f"{deck.name}: the surface must be level")
        assets = []
        for obj in deck.children:
            if obj.type != "EMPTY":
                raise ValueError(f"{obj.name}: expected an asset Empty")
            mat = obj.matrix_world
            x, y, h = mat.translation + Vector(move)
            axes = mat.to_3x3()
            size = axes.col[0].length
            angle = math.atan2(axes[0][1], axes[1][1])
            if abs(h-z) > .001 or size <= 0 or any(
                (axis - size * Vector(expected)).length > .0001
                for axis, expected in zip(axes.col, [(math.cos(angle), -math.sin(angle), 0),
                                                     (math.sin(angle), math.cos(angle), 0), (0, 0, 1)])
            ):
                raise ValueError(f"{obj.name}: seat upright on {deck.name} with uniform positive scale")
            ref = dict(kind=obj["kind"], variant=obj["variant"], at=[round(x, 4), round(y, 4)],
                       heading_deg=round(math.degrees(angle) % 360, 5) % 360)
            if "model" in obj:
                ref["model"] = obj["model"]
            if abs(size - 1) > .0001:
                ref["scale"] = round(size, 5)
            assets.append(ref)
        result.append(dict(cover=deck["cover"], height_m=round(z, 4), ev=deck["ev"],
                           ring=[[round(p.x, 4), round(p.y, 4)] for p in verts], assets=assets))
    return result
