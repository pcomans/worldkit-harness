"""Run with WK_PYTHON and a local Latin font path. See STRUCTURE_MODELS.md."""
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/lib"))
from export_building import lettering, solid
from model_budget import check_model
from structure_export import surface_values, write_glb

# The modelling precision is independent of the normal and UV grid.
# Include negative coordinates, wrapping textures and an exact seam.
samples = np.array([-2.000008, -0.123456, 0, 0.999994, 1, 5.31619], dtype="<f4")
original = samples.copy()
assert surface_values(samples, None) is samples
compact = surface_values(samples, 16)
assert compact.dtype == samples.dtype
np.testing.assert_array_equal(samples, original)
np.testing.assert_array_equal(compact * 65536, np.rint(original * 65536))
np.testing.assert_allclose(compact, original, rtol=0, atol=0.5 / 65536)

font = Path(sys.argv[1])
ink = bpy.data.materials.new("frame.ink")
sign = lettering("HALL 08", font=font, material=ink, height=0.6, depth=0.06, spacing=1.1)
sign.location = (1, 2, 3)
sign.rotation_euler.x = np.pi / 2
bpy.context.view_layer.update()
volume = solid([sign], id="sign", ev="test", far="none", materials={ink.name: ink.name})
points = np.array(volume["vertices"])
low, high = points.min(0), points.max(0)
np.testing.assert_allclose((low + high) / 2, [1, 1.97, 3], atol=1e-5)
np.testing.assert_allclose((high - low)[1:], [0.06, 0.6], atol=1e-5)
# Six closed letters with four through holes (A, 0 and 8).
assert len(points) - len(volume["triangles"]) / 2 == 2 * (6 - 4)
with TemporaryDirectory() as directory:
    info = write_glb(Path(directory) / "sign.glb", [sign], {})
    plain = check_model("sign", (Path(directory) / "sign.glb").read_bytes())
    assert info["triangles"] == len(volume["triangles"])

    compact = write_glb(Path(directory) / "compact.glb", [sign], {}, surface_bits=16)
    assert compact["triangles"] == info["triangles"]
    assert compact["bytes"] < info["bytes"]

    # Two solid paints on the same finish can share one instanced draw.
    def painted():
        path = Path(directory) / "paint.glb"
        write_glb(path, [obj], {})
        data = path.read_bytes()
        return json.loads(data[20 : 20 + int.from_bytes(data[12:16], "little")]), check_model("paint", data)

    deps = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(sign.evaluated_get(deps))
    obj = bpy.data.objects.new("paint", mesh)
    bpy.context.collection.objects.link(obj)
    colors = mesh.color_attributes.new("COLOR_0", "FLOAT_COLOR", "POINT")
    for i, item in enumerate(colors.data):
        item.color = (0.2 if i % 2 else 0.72, 0.5, 0.3, 1.0)
    doc, budget = painted()
    [primitive] = doc["meshes"][0]["primitives"]
    attrs = primitive["attributes"]
    assert "COLOR_0" in attrs
    color = doc["accessors"][attrs["COLOR_0"]]
    assert color["count"] == doc["accessors"][attrs["POSITION"]]["count"]
    assert color["type"] == "VEC3" and color["componentType"] == 5126
    # The player stores RGB attributes as float4 with opaque alpha.
    for key in ["decoded_bytes", "gpu_bytes"]:
        assert budget[key] == plain[key] + color["count"] * 16, budget
    colors.data[0].color = (0.8, 0.1, 0.2, 0.5)
    try:
        painted()
    except ValueError as err:
        assert "COLOR_0" in str(err)
    else:
        raise AssertionError("lost vertex alpha")

for text in ["A\u4E00", " ", "A\nB"]:
    try:
        lettering(text, font=font, material=ink, height=0.6, depth=0.06, spacing=1.1)
    except ValueError as error:
        if text.startswith("A\u4E00"):
            assert "U+4E00" in str(error)
    else:
        raise AssertionError(f"accepted {text!r}")
