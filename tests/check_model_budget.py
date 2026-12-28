"""Run with WK_PYTHON. No Blender scene needed."""
import io
import json
import struct
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/lib"))
from model_budget import check_model


def triangle(size):
    jpeg = io.BytesIO()
    Image.new("RGB", (4, 4)).save(jpeg, "JPEG")
    data = jpeg.getvalue()
    doc = {
        "asset": {"version": "2.0"},
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1}, "indices": 2, "material": 0}]}],
        "accessors": [
            {"count": 3, "type": "VEC3", "componentType": 5126, "bufferView": 0},
            {"count": 3, "type": "VEC2", "componentType": 5126, "bufferView": 1},
            {"count": 3, "type": "SCALAR", "componentType": 5123, "bufferView": 2},
        ],
        "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
        "textures": [{"source": 0}],
        "images": [{"bufferView": 3, "mimeType": "image/jpeg"}],
        "bufferViews": [{"buffer": 0, "byteOffset": start, "byteLength": n}
                        for start, n in [(0, 36), (36, 24), (60, 6), (68, len(data))]],
        "buffers": [{"byteLength": size - 2076}],
    }
    return (struct.pack("<4sIII4s", b"glTF", 2, size, 2048, b"JSON") + json.dumps(doc).encode().ljust(2048)
            + struct.pack("<I4s", size - 2076, b"BIN\0") + (bytes(68) + data).ljust(size - 2076, b"\0"))


limit = 10 * 1024 * 1024
metrics = check_model("arch.glb", triangle(limit))
assert metrics["glb_bytes"] == limit
assert metrics["triangles"] == metrics["materials"] == 1
assert metrics["decoded_bytes"] == 66 + 4 * (16 + 4 + 1)
assert metrics["gpu_bytes"] == 66 + 8 * 3
try:
    check_model("arch.glb", triangle(limit + 4))
except ValueError as error:
    assert all(word in str(error) for word in ["arch.glb", str(limit + 4), str(limit), "triangles", "gpu_bytes"])
else:
    raise AssertionError("accepted an over-budget GLB")
