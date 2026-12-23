"""[Street study] Boulders for mapped rock armour: where each stone of a breakwater, a revetment
or a groyne of rock lies. A study tool: nothing in the build reads its output.

    python3 rocks.py <osmium geojsonseq export> <out folder>

The map gives the outline and that it is rock. The stones themselves are inferred: a jittered grid
of quarry stones, and small ones between them. The player stands each on the ground under it.
"""

import json
import math
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

# Metres between stones, their smallest and largest size, and how they lean to the small end.
CLASSES = [(1.15, 1.15, 2.2, 1.8), (0.85, 0.45, 0.85, 1.0)]


def rock_armour(tags):
    built = tags.get("man_made") in ("breakwater", "groyne", "revetment")
    return built and tags.get("material") in ("rock", "stone", "rocks", "boulders")


def main():
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    stones, areas = [], 0
    for line in source.read_text().split("\n"):
        line = line.strip("\x1e ")
        if not line:
            continue
        feature = json.loads(line)
        ground = shape(feature["geometry"])
        if "Polygon" not in ground.geom_type or not rock_armour(feature["properties"]):
            continue
        areas += 1
        east = 111320 * math.cos(math.radians(ground.centroid.y))
        west, south, right, north = ground.bounds
        plan = shapely.transform(ground, lambda p: (p - [west, south]) * [east, 110574])
        shapely.prepare(plan)
        random = np.random.default_rng(int("".join(c for c in feature["id"] if c.isdigit())))
        for step, least, most, lean in CLASSES:
            x, y = np.meshgrid(np.arange(0, (right - west) * east, step), np.arange(0, (north - south) * 110574, step))
            at = np.column_stack([x.ravel(), y.ravel()])
            at += random.uniform(-0.45, 0.45, at.shape) * step
            size = least + (most - least) * random.random(len(at)) ** lean
            kept = shapely.contains_xy(plan, at[:, 0], at[:, 1])
            for (e, n), s in zip(at[kept], size[kept]):
                stones.append([round(west + e / east, 7), round(south + n / 110574, 7), round(float(s), 2)])
    if not stones:
        raise SystemExit("no mapped rock armour in the export")
    (out / "rocks.json").write_text(json.dumps(stones, separators=(",", ":")))
    print(f"{len(stones)} stones in {areas} areas of rock armour")


main()
