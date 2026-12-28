"""Evaluated Blender objects -> worldkit/building v1 solid volumes.

Call solid() once per semantic group of closed shells. Material names refer to
the evaluated object slots. The caller owns the world-to-building transform,
the palette, evidence, grouping, file header and choice of distant forms.
"""
from collections import defaultdict
from math import fsum, isfinite
import bpy
import numpy as np


def _orient(vertices, triangles, label):
    """Propagate consistent winding, then test signed volume per component."""
    xyz = np.asarray(vertices, dtype=np.float64)
    a, b, c = xyz[triangles].transpose(1, 0, 2)
    normals = np.cross(b - a, c - a)
    bad = np.flatnonzero(np.linalg.norm(normals, axis=1) < 2e-9)
    if bad.size:
        raise ValueError(f"{label}: degenerate triangle {bad[0]} at {a[bad[0]]}")

    uses = defaultdict(list)
    for k, (i, j, h) in enumerate(triangles):
        for u, v in ((i, j), (j, h), (h, i)):
            uses[min(u, v), max(u, v)].append((k, u < v))
    adjacency = [[] for _ in triangles]
    for (u, v), pair in uses.items():
        if len(pair) != 2:
            raise ValueError(f"{label}: {len(pair)} uses of edge {vertices[u]} to {vertices[v]}")
        (i, d1), (j, d2) = pair
        adjacency[i].append((j, d1 == d2))
        adjacency[j].append((i, d1 == d2))

    flip = [None] * len(triangles)
    for seed in range(len(triangles)):
        if flip[seed] is not None:
            continue
        flip[seed] = False
        shell = [seed]
        for i in shell:
            for j, reverse in adjacency[i]:
                required = flip[i] ^ reverse
                if flip[j] is None:
                    flip[j] = required
                    shell.append(j)
                elif flip[j] != required:
                    raise ValueError(f"{label}: inconsistent topology at triangle {j}")
        # Use a local origin even for small parts far from the frame origin.
        products = np.einsum('ij,ij->i', a[shell] - a[seed], normals[shell])
        six_volume = fsum(-v if flip[i] else v for i, v in zip(shell, products))
        if not six_volume:
            raise ValueError(f"{label}: zero-volume shell at triangle {seed}")
        for i in shell:
            if flip[i] ^ (six_volume < 0):
                triangles[i].reverse()


def solid(objects, *, id, ev, far, materials, to_frame=tuple, swatch=None,
          front_steps=False, made_by=None, depsgraph=None):
    """Return a JSON-ready volume. to_frame(world_xyz) returns (u,v,z) in m.

    Round to 10 microns to absorb Blender float noise. Weld by the actual
    serialized position, including across UV seams and object boundaries.
    The building reader must still check overlaps, fit and tile precision.
    """
    if front_steps and far != "none":
        raise ValueError(f"{id}: front_steps requires far='none'")
    graph = depsgraph or bpy.context.evaluated_depsgraph_get()
    indices = {}
    groups = defaultdict(list)
    for obj in objects:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        if mesh is None:
            raise ValueError(f"{id}: {obj.name} has no evaluated mesh")
        try:
            mesh.calc_loop_triangles()
            slots = [slot.material for slot in evaluated.material_slots]
            points = [tuple(round(float(x), 5) for x in to_frame(evaluated.matrix_world @ v.co))
                      for v in mesh.vertices]
            for face in mesh.loop_triangles:
                slot = face.material_index
                if slot >= len(slots) or slots[slot] is None:
                    raise ValueError(f"{id}: {obj.name} has no material in slot {slot}")
                name = slots[slot].name
                if name not in materials:
                    raise ValueError(f"{id}: {obj.name} has unmapped material {name!r}")
                tri = []
                for k in face.vertices:
                    p = points[k]
                    if len(p) != 3 or not all(map(isfinite, p)) or not 0 <= p[2] <= 1000:
                        raise ValueError(f"{id}: {obj.name} has invalid building coordinates {p}")
                    tri.append(indices.setdefault(p, len(indices)))
                groups[materials[name]].append(tri)
        finally:
            evaluated.to_mesh_clear()
    if not groups:
        raise ValueError(f"{id}: no triangles")
    vertices = list(indices)
    swatch = swatch or max(groups, key=lambda s: len(groups[s]))
    triangles, parts = [], []
    for paint, faces in groups.items():
        if paint != swatch:
            parts.append(dict(id=paint.replace('.', '_'), swatch=paint,
                              ranges=[[len(triangles), len(faces)]]))
        triangles.extend(faces)
    _orient(vertices, triangles, id)
    result = dict(id=id, kind="solid", ev=ev, far=far, swatch=swatch,
                  vertices=vertices, triangles=triangles)
    if parts:
        result["parts"] = parts
    if front_steps:
        result["front_steps"] = True
    if made_by:
        result["made_by"] = made_by
    return result


def lettering(text, *, font, material, height, depth, spacing=1, resolution=3):
    """Link a raised sign mesh. Its origin is the centre of the back, +Z faces out.

    Dimensions are metres. Spacing is Blender's character spacing (1 is normal).
    """
    from pathlib import Path
    from fontTools.ttLib import TTFont

    if not text.strip() or not text.isprintable():
        raise ValueError(f"expected one printable line of lettering, got {text!r}")
    if not all(isfinite(x) and x > 0 for x in (height, depth)):
        raise ValueError(f"{text!r}: expected positive finite height and depth")
    path = Path(font).expanduser().resolve(strict=True)
    with TTFont(path, lazy=True) as face:
        cmap = face.getBestCmap() or {}
        for char in text:
            if ord(char) not in cmap:
                raise ValueError(f"{path}: missing {char!r} (U+{ord(char):04X}) in {text!r}")

    curve = bpy.data.curves.new(text, "FONT")
    obj = bpy.data.objects.new(text, curve)
    try:
        curve.font = bpy.data.fonts.load(str(path), check_existing=True)
        curve.body = text
        curve.resolution_u = resolution
        curve.space_character = spacing
        if curve.resolution_u != resolution or not np.isclose(curve.space_character, spacing):
            raise ValueError(f"{text!r}: resolution or spacing outside Blender's range")
        curve.extrude = 0.5
        curve.materials.append(material)
        bpy.context.collection.objects.link(obj)
        graph = bpy.context.evaluated_depsgraph_get()
        mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph))
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.curves.remove(curve)

    # Fit the visible ink, independent of side bearings, ascenders and baseline.
    points = np.empty((len(mesh.vertices), 3), dtype=np.float32)
    mesh.vertices.foreach_get("co", points.ravel())
    if not len(points) or not np.ptp(points[:, 1]):
        bpy.data.meshes.remove(mesh)
        raise ValueError(f"{path}: no visible lettering for {text!r}")
    low, high = points.min(0), points.max(0)
    points[:, :2] -= (low[:2] + high[:2]) / 2
    points[:, :2] *= height / (high[1] - low[1])
    points[:, 2] = (points[:, 2] - low[2]) * depth / (high[2] - low[2])
    mesh.vertices.foreach_set("co", points.ravel())
    mesh.update()
    sign = bpy.data.objects.new(text, mesh)
    bpy.context.collection.objects.link(sign)
    return sign
