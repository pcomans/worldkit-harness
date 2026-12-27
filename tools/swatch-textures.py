# [Building looks] Make a building texture from words, or another tone of one we have.
"""The one way a set gets into the swatch library (docs/LOOKS.md, Textures).

    python tools/swatch-textures.py <asset checkout> <originals folder> <surface> [<surface> ...]

A surface is an entry of <asset checkout>/studies/textures/recipes.json: the words and the seed it was made
from, the model that made it, `grain_m`, the metres one picture of it covers, and the swatches that wear it. Each of those
swatches is in pipeline/kit/palette.json, which gives its colour, its roughness and `tile_m`, the
metres its own maps cover. A surface with "from" instead of all that takes the maps of that swatch, for
another tone of a surface the library has.

fal makes the maps (PATINA is paid, about $0.07 a surface; needs FAL_KEY) unless the originals folder
has them. The same words and seed need not give the same picture again: keep the originals. It draws
the grain of a material well and masonry badly, so ask it for the plain material and lay the blocks here.

A swatch of the recipe can say how its maps are dialled:
  even      how much of the slow change in brightness across the picture is taken out, 0 to 1. It is
            what makes a repeat show on a long wall.
  contrast  of the colour around its mean, 1 as made
  relief    of the normal map, 1 as made
  gloss     how far roughness strays from its mean, 1 as made
  weather   how strong the soft clouds and rain streaks over the whole tile are (0)
  blocks    cuts the material into blocks, each from another spot of the picture:
    size    [width, height] of a block in metres; the tile holds a whole number of them.
            One as high as the tile runs on without a joint, for grooves
    bond    how far each course is shifted from the one below, in blocks (0.5)
    joint   [width, depth] in metres; [0, 0] and pieces meet without a line, which hides the repeat of
            a grained stone
    mortar  how bright a joint is beside the block (0.6), or its own colour ("#b5aea2")
    vary    how far one block's brightness is from another's (0.05)
    header  metres of a short block after each long one, for Flemish bond (0, none). `bond` then counts in
            long and short together
    pair    the colours of the long blocks and of the short ones, ["#c5aa88", "#906751"] (none). The
            palette's colour has to be what they and the mortar mix to
    hue     how much warmer or cooler one block is than another (0)
    tilt    how far out of true a block stands, as a slope (0.004)
    lap     metres a course stands out at its lower edge, for slates and shingles (0)

A material whose edges do not meet is refused.
"""
import json, os, sys, urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

PALETTE = Path(__file__).parent.parent / "pipeline/kit/palette.json"
MAPS = ("basecolor", "normal", "roughness")
SIZE = 1024
DIALS = {"even": 0.7, "contrast": 1.0, "relief": 1.0, "gloss": 1.0, "weather": 0.0, "blocks": None}
BLOCKS = {"size": None, "bond": 0.5, "joint": [0.006, 0.004], "mortar": 0.6, "vary": 0.05, "header": 0.0, "pair": None, "hue": 0.0, "tilt": 0.004, "lap": 0.0}
# The layout is drawn this many times finer than the maps: a joint is a pixel or two wide.
FINE = 3
# A step across the edge of the tile may be this much larger than the steps just inside it.
SEAM = 1.6


def generate(surface, recipe, originals):
    ask = {"prompt": recipe["words"], "maps": MAPS, "seed": recipe["seed"], "enable_prompt_expansion": False, "image_size": "square_hd"}
    head = {"Authorization": "Key " + os.environ["FAL_KEY"], "Content-Type": "application/json"}
    request = urllib.request.Request("https://fal.run/" + recipe["model"], json.dumps(ask).encode(), head)
    images = json.load(urllib.request.urlopen(request, timeout=280))["images"]
    urls = {image["map_type"]: image["url"] for image in images if image.get("map_type")}
    for name in MAPS:
        urllib.request.urlretrieve(urls[name], originals / f"{surface}.{name}.png")


def rgb(hex):
    return np.array([int(hex[i:i + 2], 16) / 255 for i in (1, 3, 5)])


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def screen(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 0) ** (1 / 2.4) - 0.055)


def slow(a):
    """What is left of `a` when everything smaller than about a third of the picture is blurred away.
    The picture repeats, so the blur goes round its edges."""
    f = np.fft.fftfreq(SIZE)[:, None] ** 2 + np.fft.fftfreq(SIZE)[None, :] ** 2
    return np.real(np.fft.ifft2(np.fft.fft2(a) * np.exp(-2 * (np.pi * SIZE / 9) ** 2 * f)))


def weather(tile_m, chance):
    """Clouds a quarter of a metre wide and streaks that run down, around 0, going round the edges."""
    f = np.fft.fftfreq(SIZE, tile_m / SIZE)
    noise = np.fft.fft2(chance.standard_normal((SIZE, SIZE)))
    out = 0
    for down, along in ((0.25, 0.25), (0.6, 0.03)):
        soft = np.real(np.fft.ifft2(noise * np.exp(-2 * np.pi**2 * ((down * f[:, None]) ** 2 + (along * f[None, :]) ** 2))))
        out = out + soft / soft.std() / 2
    return out


def coarser(a, size):
    """The square picture `a` at `size` pixels, each channel by itself."""
    planes = [np.asarray(Image.fromarray(p.astype(np.float32)).resize((size, size), Image.BOX)) for p in np.moveaxis(np.atleast_3d(a), 2, 0)]
    return np.dstack(planes)


def lay(blocks, tile_m, chance):
    """Which block each pixel is in, its place along the course in pixels, how much of it is joint
    (0 to 1), and the slope of the layout."""
    n, metre = SIZE * FINE, tile_m / SIZE / FINE
    wide, high = blocks["size"]
    pitch = wide + blocks["header"]
    across, courses = round(tile_m / pitch), round(tile_m / high)
    if abs(across * pitch - tile_m) > 1e-6 or abs(courses * high - tile_m) > 1e-6 or (courses * blocks["bond"]) % 1:
        sys.exit(f"blocks of {pitch} x {high} m, shifted by {blocks['bond']}, do not fill a tile of {tile_m} m")
    if blocks["pair"] and not (blocks["header"] and len(blocks["pair"]) == 2):
        sys.exit("a pair is two colours, of the long blocks and of the short ones, and needs a header")
    at = (np.arange(n) + 0.5) * metre
    course = np.floor(at / high).astype(int)
    down = at - course * high
    along = (at[None, :] - (course * blocks["bond"] * pitch)[:, None]) % tile_m
    number = np.minimum((along / pitch).astype(int), across - 1)
    side = along - number * pitch
    if blocks["header"]:
        short = side >= wide
        number, across = 2 * number + short, 2 * across
        side, wide = side - wide * short, np.where(short, blocks["header"], wide)
    edge = np.minimum(side, wide - side)
    if courses > 1 and not blocks["lap"]:
        edge = np.minimum(edge, np.minimum(down, high - down)[:, None])
    width, depth = blocks["joint"]
    joint = np.clip((width / 2 + metre - edge) / (2 * metre), 0, 1) if width else np.zeros((n, n))
    height = -depth * joint + blocks["lap"] * (down / high)[:, None]
    slope = np.dstack([np.roll(height, 1, 1) - np.roll(height, -1, 1), np.roll(height, -1, 0) - np.roll(height, 1, 0)]) / (2 * metre)
    if blocks["lap"]:
        joint = np.maximum(joint, np.clip(1 - down / (2 * blocks["lap"]), 0, 1)[:, None])
    lean = chance.uniform(-blocks["tilt"], blocks["tilt"], (courses * across, 2))
    block = course[:, None] * across + number
    slope = coarser(slope + lean[block], SIZE)
    first = np.ceil(course[FINE // 2::FINE] * blocks["bond"] * pitch * SIZE / tile_m - 0.5).astype(int)
    place = (np.arange(SIZE)[None, :] - first[:, None]) % SIZE
    return block[FINE // 2::FINE, FINE // 2::FINE], place, coarser(joint, SIZE)[..., 0], slope


def settle(name, draw, target):
    """Moves what `draw` is given until the mean of the picture it returns is `target`: roughly on
    one pixel in sixteen, then on all of them."""
    at = np.array(target, float)
    for every in [4] * 30 + [1] * 3:
        picture = draw(at, every)
        off = target - picture.mean((0, 1))
        at = np.clip(at + off, 1e-4, 1)
    if np.abs(off).max() > 1 / 255:
        sys.exit(f"{name}: its mean ends {np.abs(off).max():.3f} from the palette's: less contrast, weather or gloss")
    return picture


def dial(maps, swatch, tile_m, grain_m, how, seed):
    """The three maps of one swatch, 0 to 1, from the maps as made."""
    light = linear(maps["basecolor"])
    grey = light.mean(2)
    light = light * (grey.mean() / np.maximum(slow(grey), 1e-3))[..., None] ** how["even"]
    ratio = (light / light.mean((0, 1))) ** how["contrast"]
    rough = maps["roughness"].mean(2)
    stray = ((rough - (1 - how["even"]) * rough.mean() - how["even"] * slow(rough)) * how["gloss"])[..., None]
    normal = maps["normal"] * 2 - 1
    slope = normal[..., :2] / np.maximum(normal[..., 2:], 0.05)
    slope = (slope - slope.mean((0, 1))) * how["relief"]

    # The material at the scale of the swatch's own maps.
    size = round(SIZE * grain_m / tile_m)
    down, right = np.mgrid[:SIZE, :SIZE]
    chance = np.random.default_rng(seed)
    mortar, joint = 0, np.zeros((SIZE, SIZE, 1))
    if how["blocks"]:
        blocks = how["blocks"]
        block, right, joint, layout = lay(blocks, tile_m, chance)
        count = block.max() + 1
        down, right = down + chance.integers(0, size, count)[block], right + chance.integers(0, size, count)[block]
        warm = chance.uniform(-blocks["hue"], blocks["hue"], count)
        shade = (1 + chance.uniform(-blocks["vary"], blocks["vary"], count))[:, None] * np.stack([1 + warm, np.ones(count), 1 - warm], 1)
    elif SIZE % size:
        sys.exit(f"{swatch['id']}: a tile of {tile_m} m does not hold a whole number of pictures of {grain_m} m")
    ratio, stray, slope = (coarser(a, size)[down % size, right % size] for a in (ratio, stray, slope))
    if how["blocks"]:
        joint = joint[..., None]
        own = isinstance(blocks["mortar"], str)
        mortar = linear(rgb(blocks["mortar"])) if own else 0
        if blocks["pair"]:
            pair = np.array([linear(rgb(c)) for c in blocks["pair"]])
            shade = shade * (pair / pair.mean(0))[np.arange(count) % 2]
        ratio = ratio * shade[block] * (1 - joint) + (0 if own else blocks["mortar"]) * joint
        stray = stray * (1 - joint) + 0.3 * joint
        slope = slope * (1 - joint) + layout

    wear = (1 + how["weather"] * weather(tile_m, chance))[..., None]
    base = settle(f"{swatch['id']} colour", lambda at, n: np.clip(screen((ratio[::n, ::n] * linear(at) + mortar * joint[::n, ::n]) * wear[::n, ::n]), 0, 1), rgb(swatch["colour"]))
    if how["blocks"] and blocks["pair"]:
        for kind, colour in enumerate(blocks["pair"]):
            laid = base[(block % 2 == kind) & (joint[..., 0] < 0.01)].mean(0)
            if np.abs(laid - rgb(colour)).max() > 4 / 255:
                sys.exit(f"{swatch['id']}: blocks of {colour} come out {(laid * 255).round().astype(int)}, not {(rgb(colour) * 255).astype(int)}: {swatch['colour']} is not what the pair and the mortar mix to")
    rough = settle(f"{swatch['id']} roughness", lambda at, n: np.clip(at + stray[::n, ::n], 0.05, 1), np.array([swatch["roughness"]]))[..., 0]
    normal = np.dstack([slope, np.ones((SIZE, SIZE))])
    normal = normal / np.linalg.norm(normal, axis=2, keepdims=True) / 2 + 0.5
    return {"basecolor": base, "normal": normal, "roughness": rough}


def seams(picture):
    """How much larger the step over the tile's edge is than the steps in the rows beside it."""
    worst = 0
    for axis in (0, 1):
        step = np.abs(np.roll(picture, -1, axis) - picture)
        step = step.mean(tuple(i for i in range(picture.ndim) if i != axis))
        inside = np.quantile(step[:-1], 0.98)
        worst = max(worst, step[-1] / max(inside, 2 / 255))
    return worst


def main():
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    assets, originals = Path(sys.argv[1]), Path(sys.argv[2])
    originals.mkdir(parents=True, exist_ok=True)
    recipes = json.loads((assets / "studies/textures/recipes.json").read_text())["surfaces"]
    palette = {s["id"]: s for s in json.loads(PALETTE.read_text())["swatches"]}
    library = assets / "textures/swatches"
    for surface in sys.argv[3:]:
        recipe = recipes[surface]
        if "from" in recipe:
            files = {m: library / recipe["from"] / f"{m}.png" for m in MAPS}
            grain_m = json.loads((library / recipe["from"] / "texture.json").read_text())["tile_m"]
        else:
            files = {m: originals / f"{surface}.{m}.png" for m in MAPS}
            grain_m = recipe["grain_m"]
            if not all(f.exists() for f in files.values()):
                generate(surface, recipe, originals)
        made = {m: np.asarray(Image.open(f).convert("RGB"), float) / 255 for m, f in files.items()}
        for m, picture in made.items():
            if picture.shape != (SIZE, SIZE, 3):
                sys.exit(f"{files[m]}: {picture.shape[1]} x {picture.shape[0]}, not {SIZE} x {SIZE}")
            if seams(picture) > SEAM:
                sys.exit(f"{surface}: the edges of {m} do not meet ({seams(picture):.2f}, at most {SEAM}): try another seed")
        for swatch, own in recipe["swatches"].items():
            if "tile_m" not in palette.get(swatch, {}):
                sys.exit(f"{surface}: {swatch} is not in {PALETTE.name} with a tile_m")
            unknown = set(own) - set(DIALS) | set(own.get("blocks", {})) - set(BLOCKS)
            if unknown:
                sys.exit(f"{surface}: {swatch}: no dial called {', '.join(sorted(unknown))}")
            s, how = palette[swatch], DIALS | own
            if how["blocks"]:
                how["blocks"] = BLOCKS | how["blocks"]
            tile_m = s["tile_m"]
            maps = dial(made, s, tile_m, grain_m, how, recipe.get("seed", 0))
            out = library / swatch
            out.mkdir(exist_ok=True)
            for m, picture in maps.items():
                Image.fromarray((picture * 255).round().astype(np.uint8)).save(out / f"{m}.png", optimize=True)
            mean = np.asarray(Image.open(out / "roughness.png"), float).mean() / 255
            source = f"{recipe['from']}'s maps" if "from" in recipe else f"fal ({recipe['model']})"
            write(out / "texture.json", {"format": "worldkit/swatch-texture", "version": 1, "swatch": swatch, "tile_m": tile_m,
                  "roughness_mean": round(mean, 3), "source": f"{source}, dialled to the palette's colour and roughness (dial.json); studies/textures/recipes.json, {surface}"})
            write(out / "dial.json", {"swatch": swatch, "target_colour": s["colour"], "roughness_target": s["roughness"], **how})
            print(f"{swatch} ({surface}): tile {tile_m} m, roughness {mean:.3f}")


def write(path, record):
    path.write_text(json.dumps(record, indent=1) + "\n")


if __name__ == "__main__":
    main()
