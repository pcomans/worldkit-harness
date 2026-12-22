"""Bark study: one trunk section and two thin limbs with the bark material, sunlit close camera.

    python -B dev/barktest.py OUT.jpg
"""
import sys, os
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import bpy, numpy as np
import surface, wood, model, stage, render
out = sys.argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
render.settings(sc, 1000, 750, 48)
m = surface.bark()
rng = np.random.default_rng(3)
for x, r0, r1 in ((-.15, .24, .2), (.42, .07, .05), (.62, .025, .018)):
    z = np.linspace(-.2, 2.6, 30)
    pts = np.stack([np.full_like(z, x) + .02 * np.sin(z * 2), .03 * np.sin(z * 1.3), z], -1)
    v, f, bark, girth, cut = wood.tube(pts, np.linspace(r0, r1, 30), rng, kind=None)
    model.mesh('bark%.2f' % x, v, f, [m], point_attrs={'bark': ('FLOAT_VECTOR', bark), 'girth': ('FLOAT', girth), 'cut': ('FLOAT', cut)})
stage.light(sc)
bpy.ops.object.camera_add(); cam = bpy.context.object; sc.camera = cam
render.aim(cam, (.15, -1.6, 1.25), (.15, 0, 1.2), 50)
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
os._exit(0)
