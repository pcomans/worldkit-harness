"""Build the shared Blender model library with the configured WK_PYTHON."""

import json
from math import ceil, hypot
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [
    str(ROOT / d)
    for d in (
        "studies/transit-shelter",
        "studies/forecourt",
        "studies/street-furniture",
        "tools/lib",
    )
]
import curb
import terrace
import recreation
import traction
import parking
from levels import levels
from shelter import Shelter, build, finishes
from structure_export import export, swatch_textures


STREET = {
    "trolley": (traction.trolley, ("Mast",)),
    "garage": (
        parking.garage,
        (
            "Deck",
            "Pier",
            "Core",
            "Guard",
            "Booth",
            "Gate",
            "Reader",
            "Sill",
            "Clearance",
        ),
    ),
    "island": (curb.island, ("Platform",)),
    "dock": (curb.dock, ("Terminal", "Lock")),
    "furniture": (terrace.furniture, ()),
    "parklet": (curb.parklet, ("End rail", "Road rail", "Trough")),
    "bleachers": (recreation.bleachers, ("Bench plank", "Footboard", "Guard rail")),
    "play": (recreation.play, ("Landing", "Tower", "Side guard", "Tread")),
}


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
    # Rebuild the street recipes while keeping separately authored models.
    library = output / "library.json"
    retained = []
    if library.exists():
        previous = json.loads(library.read_text())
        if previous["version"] != 1:
            raise ValueError(f"{library}: expected version 1")
        for entry in previous["variants"]:
            if entry["config"]["family"] in ("landmark", "sculpture"):
                if entry["name"] in recipes:
                    raise ValueError(f"{entry['name']} already names a separately authored model")
                retained.append(entry)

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
            hits = ("Roof cap", "Island", "Column", "Bollard")
            distances = [15, 52, 115, 260]
        elif family in STREET:
            builder, hits = STREET[family]
            grade = args.pop("grade", 0)
            mats = curb.finishes()
            groups = []
            for lod in range(4):
                parts = curb.Furniture(lod, mats)
                builder(parts, **args)
                parts.on_grade(grade)
                groups.append(list(parts.group.objects))
            # Street LOD is measured from the centre. Keep the gate and the
            # ends of a long row in full detail for a pedestrian beside them.
            radius = ceil(hypot(args["width"], args["depth"]) / 2)
            ranges = [18, 55, 135, 340] if family == "garage" else [10, 32, 73, 150]
            distances = [
                max(limit, radius + margin)
                for limit, margin in zip(ranges, (3, 9, 32, 80), strict=True)
            ]
        else:
            raise ValueError(f"Unknown family {family}")
        if family != "forecourt":
            for mat in mats.values():
                bs = mat.node_tree.nodes.get("Principled BSDF")
                mat.roughness = bs.inputs["Roughness"].default_value
                mat.metallic = bs.inputs["Metallic"].default_value
        if family != "shelter":
            names = {o.data.materials[0].name for o in groups[0]}
            if family != "forecourt":
                names &= {"exposed_concrete.1", "exposed_concrete.3", "finish.wood", "metal_sheet.26"}
            textures = swatch_textures(names, swatches)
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
        elif family == "island":
            # Walkable steps approximate the slope with less than 2 cm error.
            ramp, height = args["ramp"], args["height"]
            steps = ceil(height / 0.035)
            for i in range(steps):
                x = -args["width"] / 2 + (i + 0.5) * ramp / steps
                h = height * (i + 0.5) / steps
                boxes.append(
                    {
                        "shape": "box",
                        "centre_m": [
                            round(x, 4),
                            round(grade * x + (h - 0.23) / 2, 4),
                            0,
                        ],
                        "size_m": [
                            round(ramp / steps, 4),
                            round(h + 0.23, 4),
                            args["depth"],
                        ],
                    }
                )
        elif family == "dock":
            for o in groups[0]:
                if o.name.startswith("Saddle"):
                    x = o.matrix_world.translation.x
                    boxes.append(
                        {
                            "shape": "box",
                            "centre_m": [round(x, 4), round(0.49 + grade * x, 4), 0],
                            "size_m": [0.48, 0.98, 1.81],
                        }
                    )
        elif family == "furniture":
            item = args["item"]
            width, depth, height = ((.56, .56, 2.1) if item == "parasol" else
                                    (args["width"], args["depth"], .87 if item == "chair" else .766))
            boxes.append(dict(shape="box", centre_m=[0, height/2, 0], size_m=[width, height, depth]))
        elif family == "parklet":
            for o in groups[0]:
                if o.name.split(".")[0] in ("Table", "Seat"):
                    box = envelope([o])
                    height = 0.90 if o.name.startswith("Table") else 0.95
                    box["centre_m"][1] = round(
                        height / 2 + grade * box["centre_m"][0], 4
                    )
                    box["size_m"][1] = height
                    boxes.append(box)
        elif family == "play":
            # Short collision steps follow the evaluated flume, including its run-out.
            slide = next(o for o in groups[0] if o.name == "Slide")
            vertices = [slide.matrix_world @ v.co for v in slide.data.vertices]
            for i in range(0, len(vertices) - 8, 16):
                span = vertices[i : i + 24]
                lo, hi = min(v.x for v in span), max(v.x for v in span)
                h = max(v.z for v in span)
                boxes.append(
                    {
                        "shape": "box",
                        "centre_m": [round((lo + hi) / 2, 4), round(h / 2, 4), 0],
                        "size_m": [round(hi - lo, 4), round(h, 4), 0.96],
                    }
                )
        elif family == "shelter" and args.get("bench", True):
            box = envelope([o for o in groups[0] if o.name.startswith("Seat")])
            box["centre_m"][1] = 0.23
            box["size_m"][1] = 0.46
            boxes.append(box)
        results.append(export(output, name, groups, distances, boxes, textures, cfg))
    library.write_text(
        json.dumps({"version": 1, "variants": results + retained}, indent=2) + "\n"
    )


if __name__ == "__main__":
    args = list(map(Path, sys.argv[1:]))
    create(args[0], json.loads(args[1].read_text()), args[2], args[3])
