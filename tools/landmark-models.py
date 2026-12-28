"""Export a landmark to the model library, with the configured WK_PYTHON.

landmark-models.py <library folder> <palette.json> <swatches> <name>=<source folder>

A source folder holds the landmark's `model.py` (`build(level)` for levels 0 to 3
and `collision()`, each returning Blender objects, alone or in lists, dicts or groups with `obj` or `objects`),
`levels.json` (`triangles` and `until_m` of each level, `collision_triangles`) and its `building.json`, whose solids are
`build(0)` moved into the building's frame. This writes the four GLBs, adds the
landmark to `library.json`, and writes `placed.json`: the same building file with
the model's name and only what is collided with.
"""

import importlib.util
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from export_building import solid
from landscape import export_landscape
from structure_export import swatch_textures, write_glb

LAYOUT = 1
# A last level without an end of its own is in view across a whole city.
HORIZON_M = 20_000


def objects(made):
    """The Blender objects in what a model returns: one, or any nesting of lists, dicts and groups.
    None found means they are all that stands in the scene; `levels.json` says how many
    triangles must come out."""
    if isinstance(made, bpy.types.Object):
        return [made]
    if isinstance(made, dict):
        made = made.values()
    elif not isinstance(made, (list, tuple, bpy.types.bpy_prop_collection)):
        made = [v for v in (getattr(made, "obj", None), getattr(made, "objects", None)) if v is not None]
    return [o for part in made for o in objects(part)]


def extent(objs):
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in objs:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        co = np.empty(3 * len(mesh.vertices))
        mesh.vertices.foreach_get("co", co)
        m = np.asarray(evaluated.matrix_world)
        points.append(co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3])
        evaluated.to_mesh_clear()
    points = np.concatenate(points)
    return np.array([points.min(0), points.max(0)])


def shift(name, building, objs):
    """From the model's coordinates to the building's frame: a translation, the same at both corners."""
    drawn = np.array([p for v in building["volumes"] for p in v["vertices"]])
    corners = np.array([drawn.min(0), drawn.max(0)]) - extent(objs)
    if np.abs(corners[0] - corners[1]).max() > 0.002:
        raise SystemExit(f"{name}: building.json is not build(0) moved: {corners.tolist()}")
    return corners[0].round(5)


def landmark(library, palette, swatches, name, source):
    spec = importlib.util.spec_from_file_location("landmark_" + name.replace("-", "_"), source / "model.py")
    model = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(source))
    spec.loader.exec_module(model)
    building = json.loads((source / "building.json").read_text())
    counts = json.loads((source / "levels.json").read_text())
    wanted = counts["levels"]
    if len(wanted) != 4 or not all(level["until_m"] for level in wanted[:3]):
        raise SystemExit(f"{name}: levels.json needs four levels, the first three with until_m")
    lods, extents, move = [], [], None
    for i, level in enumerate(wanted):
        # Written before the next is built, each in a file of its own: a model may clear the file it builds in.
        bpy.ops.wm.read_factory_settings(use_empty=True)
        objs = objects(model.build(i)) or list(bpy.context.scene.objects)
        if move is None:
            move = shift(name, building, objs)
        extents.append(extent(objs) + move)
        swatches_used = {m.name for o in objs for m in o.data.materials} if i < 2 else ()
        info = write_glb(library / f"{name}-{i}.glb", objs, swatch_textures(swatches_used, swatches), move, palette)
        if info["triangles"] != level["triangles"]:
            raise SystemExit(f"{name}: level {i} has {info['triangles']} triangles, levels.json says {level['triangles']}")
        lods.append({"until_m": level["until_m"] or HORIZON_M} | info)
    whole = np.array(extents)
    low, high = whole[:, 0].min(0), whole[:, 1].max(0)
    entry = {"name": name, "config": {"family": "landmark"}, "lods": lods, "collision": []}
    # As the file has them: Y up, the frame's v toward -Z.
    entry["bounds_m"] = np.round([[low[0], low[2], -high[1]], [high[0], high[2], -low[1]]], 3).tolist()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body = objects(model.collision()) or list(bpy.context.scene.objects)
    bpy.context.view_layer.update()
    volumes = [
        solid(
            [obj],
            id=f"body-{i}",
            ev="inferred: what a player meets of the model, without its ornament",
            far="none",
            materials={m.name: m.name for m in obj.data.materials},
            to_frame=lambda p: tuple(np.asarray(p) + move),
            front_steps=bool(obj.get("front_steps")),
        )
        for i, obj in enumerate(body)
    ]
    solids = sum(len(v["triangles"]) for v in volumes)
    if solids != counts["collision_triangles"]:
        raise SystemExit(f"{name}: {solids} triangles to collide with, levels.json says {counts['collision_triangles']}")
    placed = {k: v for k, v in building.items() if k != "geometry_budget"} | {"model": name, "volumes": volumes}
    if hasattr(model, "landscape"):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        placed["landscape"] = export_landscape(model.landscape(), move)
    (source / "placed.json").write_text(json.dumps(placed, separators=(",", ":")) + "\n")
    print(name, "collision", solids, flush=True)
    return entry


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit(__doc__)
    library, palette, swatches = map(Path, sys.argv[1:4])
    library.mkdir(exist_ok=True, parents=True)
    file = library / "library.json"
    catalogue = json.loads(file.read_text()) if file.exists() else {"version": LAYOUT, "variants": []}
    known = {s["id"]: s for s in json.loads(palette.read_text())["swatches"]}
    name, source = sys.argv[4].split("=", 1)
    if any(v["name"] == name and v["config"]["family"] != "landmark" for v in catalogue["variants"]):
        raise SystemExit(f"{name}: a structure of the street has this name")
    # Whole or not at all: a level that fails its check leaves the library as it was.
    with TemporaryDirectory(dir=library) as made:
        entry = landmark(Path(made), known, swatches, name, Path(source).resolve())
        for lod in entry["lods"]:
            (Path(made) / lod["file"]).replace(library / lod["file"])
    # Finished tiles refer to a landmark by index. Re-export in its original slot.
    variants = catalogue["variants"]
    for i, variant in enumerate(variants):
        if variant["name"] == name:
            variants[i] = entry
            break
    else:
        variants.append(entry)
    file.write_text(json.dumps(catalogue, indent=2) + "\n")
