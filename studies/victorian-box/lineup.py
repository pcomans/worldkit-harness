"""Grow several seeds side by side on one sidewalk and render them at one scale.

    python -B -u lineup.py OUTPUT.jpg --seeds 1 2 3 4 5 6 7 8 9 10

An orthographic camera looks along +Y from the street, so every tree and the
1.75 m figure at the left share one scale. Labels are added afterwards.
"""
import argparse
import json
import os
import sys
import traceback

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import model  # noqa: E402
import render  # noqa: E402


def run():
    ap = argparse.ArgumentParser()
    ap.add_argument('output')
    ap.add_argument('--seeds', type=int, nargs='+', default=list(range(1, 11)))
    ap.add_argument('--width', type=int, default=4200)
    ap.add_argument('--samples', type=int, default=64)
    ap.add_argument('--device', choices=['GPU', 'CPU'], default='GPU')
    ap.add_argument('--blend', help='also save the lineup scene here')
    a = ap.parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    render.setup(sc, a.width, a.samples, a.device, aspect=(4, 1))
    parent = model.collection('Lineup')
    from growth import victorian_box
    # Space the trees by their own crowns, which are rarely centred on the
    # trunk, and stand the figure clear of the first one.
    x = 0.
    placed = []
    figure_x = None
    for k, seed in enumerate(a.seeds):
        crown = np.array([p for p, *_ in victorian_box(seed)['rosettes']])
        if k:
            x += .4 - crown[:, 0].min()
        else:
            figure_x = crown[:, 0].min() - 1.
        stats, coll, tree = model.make(seed, origin=(x, 0., 0.), parent=parent)
        lo, hi = stats['crown_bounds_m']
        placed.append(dict(seed=seed, x=x, height=hi[2], **{k2: stats[k2] for k2 in ('dbh_in', 'height_m', 'stems')}))
        x += crown[:, 0].max()
    model.sidewalk(model.collection('Sidewalk'), half_length=x + 6, cutouts=[p['x'] for p in placed])
    model.figure(model.collection('Scale figure'), (figure_x, -.3, 0))
    render.lighting(sc)
    cam = render.camera(sc)
    cam.data.type = 'ORTHO'
    left, right = figure_x - 1.2, x + 1.
    top = max(p['height'] for p in placed) + .8
    width = right - left
    height = max(width/4, top + 1.)
    width = height*4
    cx = (left + right)/2
    # The camera fits its sensor vertically, so the orthographic scale is the
    # frame's height; giving it the width drew everything four times too small.
    cam.data.ortho_scale = height
    cam.location = Vector((cx, -60., height/2 - .45))
    cam.rotation_euler = (np.pi/2, 0, 0)
    cam.data.clip_end = 300
    sc.render.filepath = os.path.abspath(a.output)
    if a.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a.blend), compress=True)
    bpy.ops.render.render(write_still=True)
    # Pixel positions of each trunk, for labels.
    px = sc.render.resolution_x/width
    for p in placed:
        p['px'] = round((p['x'] - (cx - width/2))*px)
    meta = dict(metres_per_pixel=1/px, figure_px=round((figure_x - (cx - width/2))*px), trees=placed)
    with open(os.path.splitext(os.path.abspath(a.output))[0] + '.json', 'w') as f:
        json.dump(meta, f, indent=1)


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
