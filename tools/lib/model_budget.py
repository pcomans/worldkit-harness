"""Size and memory estimates for exported WorldKit models. Run with WK_PYTHON and GLB paths."""
import io
import json
import struct
import sys
from pathlib import Path

from PIL import Image

# The same inclusive transfer limit as MODEL_BYTES in player/src/props.rs.
MODEL_BYTES = 10 << 20


def check_model(name, glb):
    magic, version, size, n, kind = struct.unpack_from("<4sIII4s", glb)
    if (magic, version, size, kind) != (b"glTF", 2, len(glb), b"JSON"):
        raise ValueError(f"{name}: invalid GLB header")
    doc = json.loads(glb[20:20+n])
    accessors = doc["accessors"]
    geometry = triangles = 0
    for mesh in doc["meshes"]:
        for part in mesh["primitives"]:
            if part.get("mode", 4) != 4:
                raise ValueError(f"{name}: expected triangles")
            attributes = part["attributes"]
            count = accessors[attributes["POSITION"]]["count"]
            for semantic, idx in attributes.items():
                # The player expands vertex paint to float RGBA, even for opaque RGB.
                a = accessors[idx]
                shape = "VEC4" if semantic == "COLOR_0" else a["type"]
                geometry += a["count"] * {"VEC2": 8, "VEC3": 12, "VEC4": 16}[shape]
            if "indices" in part:
                indices = accessors[part["indices"]]
                count = indices["count"]
                geometry += count * {5121: 2, 5123: 2, 5125: 4}[indices["componentType"]]
            triangles += count // 3

    decoded = gpu = geometry
    colours = set()
    for material in doc.get("materials", []):
        for ref in (material.get("pbrMetallicRoughness", {}).get("baseColorTexture"), material.get("emissiveTexture")):
            if ref:
                colours.add(doc["textures"][ref["index"]]["source"])
    for i, image in enumerate(doc.get("images", [])):
        view = doc["bufferViews"][image["bufferView"]]
        start = 28 + n + view.get("byteOffset", 0)
        with Image.open(io.BytesIO(glb[start:start + view["byteLength"]])) as picture:
            w, h = picture.size
            # player/src/mips.rs uses BC1 for opaque colour, BC3 with alpha and RGBA8 otherwise.
            block = 16 if "A" in picture.getbands() or "transparency" in picture.info else 8
        while True:
            decoded += w * h * 4
            gpu += ((w + 3) // 4) * ((h + 3) // 4) * block if i in colours else w * h * 4
            if w == h == 1:
                break
            w, h = max(1, w // 2), max(1, h // 2)
    result = dict(glb_bytes=size, decoded_bytes=decoded, gpu_bytes=gpu, triangles=triangles,
                  materials=len(doc.get("materials", [])))
    if size > MODEL_BYTES:
        raise ValueError(f"{name}: {size - MODEL_BYTES} bytes over {MODEL_BYTES} byte limit. {json.dumps(result)}")
    return result


if __name__ == "__main__":
    if not sys.argv[1:]:
        raise SystemExit(__doc__)
    failed = False
    for file in map(Path, sys.argv[1:]):
        try:
            print(file, json.dumps(check_model(file, file.read_bytes())))
        except ValueError as error:
            print(error, file=sys.stderr)
            failed = True
    sys.exit(int(failed))
