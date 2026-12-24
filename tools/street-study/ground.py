"""[Street study] The ground textures of the player's streets. A study tool: nothing in the build
reads its output.

    python tools/street-study/ground.py <originals folder> <streets folder>

Each ground is generated from the words below with fal's PATINA (paid; needs FAL_KEY), unless the
originals folder has it. The same words and seed need not give the same picture again: keep the
originals. ground_<layer>_color.webp is colour and height, ground_<layer>_relief.webp the slope along
x and y, roughness and height. The player numbers the layers in the order below (LAYERS in
player/src/street.rs, with the mean colours this prints; the cliff's is not used).
"""
import json, os, sys, urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

# A page downloads these.
PACKED = {"quality": 80, "alpha_quality": 80, "exact": True}
MAPS = ("basecolor", "normal", "roughness", "height")
GROUNDS = {
    "asphalt": "old city street asphalt seen straight from above, fine dark grey worn aggregate with small pale exposed stones, tyre polished, even flat lighting, no cracks, no markings, no shadows, uniform",
    "sidewalk": "old poured concrete city sidewalk surface seen straight from above, light warm grey, faint broom finish, small stains and dark chewing gum spots, fine sand grain, flat even lighting, no joints, no lines, no cracks",
    "grass": "short city park lawn seen straight from above, dense natural grass blades, mixed muted green and some dry straw blades, flat even lighting, no flowers",
    "bare": "old weathered urban pavement and hard packed fine grit seen straight from above, muted mid grey, evenly mottled with faint soft stains, small sand grain, flat even lighting, no leaves, no twigs, no plants, no stones larger than a pea, no joints, no lines, no cracks",
    "soil": "dry compacted city dirt with small gravel, dead leaves fragments and sparse dry weeds seen straight from above, muted grey brown, flat even lighting",
    "cliff": "weathered natural sea cliff rock face seen straight on, fractured massive sandstone and greywacke with irregular angular ledges, cracks and small overhangs, mid grey brown with faint ochre stains, large blocky fracture pattern about half a metre, flat even overcast lighting, no plants, no soil, no water, no bricks, no mortar",
}


def generate(words, name, originals):
    ask = {"prompt": words, "maps": MAPS, "seed": 7, "enable_prompt_expansion": False, "image_size": "square_hd"}
    head = {"Authorization": "Key " + os.environ["FAL_KEY"], "Content-Type": "application/json"}
    request = urllib.request.Request("https://fal.run/fal-ai/patina/material", json.dumps(ask).encode(), head)
    for image in json.load(urllib.request.urlopen(request, timeout=280))["images"]:
        kind = image.get("map_type") or image.get("type") or "image"
        urllib.request.urlretrieve(image["url"], originals / f"{name}.{kind}.png")


def main():
    if len(sys.argv) != 3:
        sys.exit("usage: ground.py <originals folder> <streets folder>")
    originals, out = map(Path, sys.argv[1:])
    for folder in (originals, out):
        folder.mkdir(parents=True, exist_ok=True)
    for layer, (name, words) in enumerate(GROUNDS.items()):
        files = [originals / f"{name}.{m}.png" for m in MAPS]
        if not all(f.exists() for f in files):
            generate(words, name, originals)
        colour, slope, rough, height = (
            np.asarray(Image.open(f).convert(mode)) for f, mode in zip(files, ("RGB", "RGB", "L", "L")))
        Image.fromarray(np.dstack([colour, height])).save(out / f"ground_{layer}_color.webp", **PACKED)
        Image.fromarray(np.dstack([slope[..., :2], rough, height])).save(out / f"ground_{layer}_relief.webp", **PACKED)
        linear = np.where(colour / 255 <= .04045, colour / 255 / 12.92, ((colour / 255 + .055) / 1.055) ** 2.4)
        print(layer, name, "mean colour", *linear.mean((0, 1)).round(4))


if __name__ == "__main__":
    main()
