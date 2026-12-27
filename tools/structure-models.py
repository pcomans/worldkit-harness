"""Build the shared Blender model library with the configured WK_PYTHON."""

import json
import subprocess
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [
    str(ROOT / d) for d in ("studies/transit-shelter", "studies/forecourt", "tools/lib")
]
from levels import levels
from shelter import Shelter, build, finishes
from structure_export import export


def envelope(objs):
    corners = [o.matrix_world @ Vector(v) for o in objs for v in o.bound_box]
    low, high = map(
        Vector,
        (
            [
                [min(axis) for axis in zip(*corners)],
                [max(axis) for axis in zip(*corners)],
            ]
        ),
    )
    x, y, z = (low + high) / 2
    w, d, h = high - low
    return {
        "shape": "box",
        "centre_m": [round(v, 4) for v in (x, z, -y)],
        "size_m": [round(v, 4) for v in (w, h, d)],
    }


def create(output, recipes, swatches, palette):
    # Rebuild the street recipes while keeping models owned by individual buildings.
    library = output / "library.json"
    landmarks = []
    if library.exists():
        previous = json.loads(library.read_text())
        if previous["version"] != 1:
            raise ValueError(f"{library}: expected version 1")
        for entry in previous["variants"]:
            if entry["config"]["family"] == "landmark":
                if entry["name"] in recipes:
                    raise ValueError(f"{entry['name']} already names a landmark")
                landmarks.append(entry)

    results = []
    palette = json.loads(palette.read_text())["swatches"]
    for name, cfg in recipes.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        sc = bpy.context.scene
        textures = {}
        family = cfg["family"]
        args = {k: v for k, v in cfg.items() if k != "family"}
        if family == "shelter":
            mats = finishes()
            for mat in mats.values():
                bs = mat.node_tree.nodes.get("Principled BSDF")
                mat.roughness = bs.inputs["Roughness"].default_value
                mat.metallic = bs.inputs["Metallic"].default_value
            groups = [list(build(Shelter(**args), i, mats).objects) for i in range(4)]
            hits = (
                "Post upright",
                "Case frame",
                "Case stile",
                "Safety glass",
                "Header",
            )
            distances = [9, 35, 84, 175]
        elif family == "forecourt":
            mats = {
                "font": bpy.data.fonts.load(
                    str(ROOT / "studies/forecourt/ForecourtSeven.otf")
                )
            }
            for sw in palette:
                m = bpy.data.materials.new(sw["id"])
                m.diffuse_color = tuple(
                    (x / 255) ** 2.2 for x in bytes.fromhex(sw["colour"][1:])
                ) + (1,)
                m.roughness = sw["roughness"]
                m.metallic = sw["metallic"]
                mats[sw["id"]] = m
            groups = levels(sc, mats, **args)
            for mat in {o.data.materials[0].name for o in groups[0]}:
                if mat.startswith(("frame.", "glass.")):
                    continue
                path = swatches / mat
                tile = json.loads((path / "texture.json").read_text())["tile_m"]
                image = subprocess.check_output(
                    [
                        "magick",
                        str(path / "basecolor.png"),
                        "-resize",
                        "256x256",
                        "-strip",
                        "-quality",
                        "88",
                        "jpeg:-",
                    ]
                )
                textures[mat] = (tile, image)
            hits = ("Roof cap", "Island", "Column", "Bollard")
            distances = [15, 52, 115, 260]
        else:
            raise ValueError(f"Unknown family {family}")
        bpy.context.view_layer.update()
        boxes = []
        for o in groups[0]:
            part = o.name.split(".")[0]
            if part not in hits:
                continue
            if part == "Column" and o.dimensions.z < 1:
                continue
            if part == "Bollard" and o.dimensions.z < 0.5:
                continue
            if part == "Island" and o.dimensions.z < 0.1:
                continue
            box = envelope([o])
            if part == "Roof cap":
                box["centre_m"][1] = args["height"] - 0.37
                box["size_m"][1] = 0.74
            boxes.append(box)
        if family == "forecourt":
            for o in groups[0]:
                if o.name.startswith("Plinth"):
                    box = envelope([o])
                    box["centre_m"][1] = 1.17
                    box["size_m"][1] = 2.08
                    boxes.append(box)
        elif args.get("bench", True):
            box = envelope([o for o in groups[0] if o.name.startswith("Seat")])
            box["centre_m"][1] = 0.23
            box["size_m"][1] = 0.46
            boxes.append(box)
        results.append(export(output, name, groups, distances, boxes, textures, cfg))
    library.write_text(
        json.dumps({"version": 1, "variants": results + landmarks}, indent=2) + "\n"
    )


if __name__ == "__main__":
    args = list(map(Path, sys.argv[1:]))
    create(args[0], json.loads(args[1].read_text()), args[2], args[3])
