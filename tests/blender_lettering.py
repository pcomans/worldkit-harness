"""Run with WK_PYTHON and a local Latin font path. See STRUCTURE_MODELS.md."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/lib"))
from export_building import lettering, solid
from structure_export import write_glb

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
    assert info["triangles"] == len(volume["triangles"])

for text in ["A\u4E00", " ", "A\nB"]:
    try:
        lettering(text, font=font, material=ink, height=0.6, depth=0.06, spacing=1.1)
    except ValueError as error:
        if text.startswith("A\u4E00"):
            assert "U+4E00" in str(error)
    else:
        raise AssertionError(f"accepted {text!r}")
