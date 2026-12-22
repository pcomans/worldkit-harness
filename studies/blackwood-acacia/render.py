"""Grow one editable blackwood acacia, save it, and optionally render views.

    python -B -u render.py SEED OUTDIR [--views front side trunk foliage lineup]
"""
import argparse
import json
import math
import os
import sys
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402

import model  # noqa: E402
import stage  # noqa: E402

VIEWS = ['front', 'side', 'trunk', 'foliage', 'lineup']


def settings(sc, width, height, samples):
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = .03
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.cycles.transparent_max_bounces = 8
    sc.render.resolution_x = width
    sc.render.resolution_y = height
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Base Contrast'
    sc.view_settings.exposure = .15


def aim(cam, pos, target, lens):
    cam.location = Vector(pos)
    cam.rotation_euler = (Vector(target) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = lens


def run():
    ap = argparse.ArgumentParser(description='Grow one editable blackwood acacia.')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='new directory for this specimen')
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=64)
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    args = ap.parse_args()
    if args.seed < 0 or args.width < 16 or args.samples < 1:
        ap.error('expected seed >= 0, width >= 16 and samples >= 1')
    args.output.mkdir(parents=True, exist_ok=False)
    os.chdir(args.output)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    settings(sc, args.width, args.width * 3 // 4, args.samples)
    sk = model.make(args.seed)
    stage.ground(args.seed, sk.traits)
    fig = stage.figure()
    sun = stage.light(sc)
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.name = 'Camera'
    sc.camera = cam
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.sensor_width = 36

    t = sk.traits
    lo, hi = sk.sites.min(0), sk.sites.max(0)
    top = max(hi[2] + .4, t['height_m'])
    half_w = max(abs(lo[0]), abs(hi[0]), abs(lo[1]), abs(hi[1])) + .5
    stats = dict(t)
    stats['crown_bounds_m'] = [np.round(lo, 2).tolist(), np.round(hi, 2).tolist()]
    Path('tree.json').write_text(json.dumps(stats, indent=1, default=float) + '\n')

    def frame(view):
        aspect = sc.render.resolution_x / sc.render.resolution_y
        if view in ('front', 'side'):
            lens = 35.
            vfov = 2 * math.atan(36 / aspect / 2 / lens)
            need = max(top + .6, 2 * half_w / aspect * 1.05 + .5)
            d = (need / 2) / math.tan(vfov / 2) * 1.12 + half_w
            target = (0, 0, need / 2 - .2)
            pos = (0, -d, 1.65) if view == 'front' else (d, 0, 1.65)
            # Keep the camera level; centre the tree by shifting the lens.
            aim(cam, pos, (target[0], target[1], 1.65), lens)
            cam.data.shift_y = (target[2] - 1.65) / (d * 36 / lens)
        elif view == 'trunk':
            cam.data.shift_y = 0
            aim(cam, (-.9, -3.4, 1.35), (0, 0, 1.45), 32)
        elif view == 'foliage':
            cam.data.shift_y = 0
            # A stretch of the crown's edge, lit from the side so the
            # phyllodes and pods show their form, seen from just outside the
            # crown at its own height with sky behind part of it.
            sun_h = Vector((-.55, -.75, 0)).normalized()
            P = sk.sites
            h = np.hypot(P[:, 0], P[:, 1])
            az = np.arctan2(P[:, 1], P[:, 0])
            u = np.c_[np.cos(az), np.sin(az)]
            lo_z, hi_z = P[:, 2].min(), P[:, 2].max()
            rel = (P[:, 2] - lo_z) / max(hi_z - lo_z, 1.)
            # Out on the edge, in the lower half, the sun across it.
            edge = h / max(h.max(), 1e-6)
            score = edge - .6 * np.abs(rel - .35) - 2 * np.abs(u @ np.array(sun_h[:2]) - .3)
            c = Vector(P[int(np.argmax(score))])
            out = Vector((c.x, c.y, 0)).normalized()
            side = Vector((-out.y, out.x, 0))
            if side.dot(sun_h) > 0:
                side = -side                   # stand on the shaded side
            # Clear of every shoot in that direction.
            near = (np.abs(np.angle(np.exp(1j * (az - math.atan2(out.y, out.x))))) < .5) & (np.abs(P[:, 2] - c.z) < 1.5)
            reach = float(h[near].max()) if near.any() else math.hypot(c.x, c.y)
            eye = out * (reach + 1.6) + side * .8
            eye.z = c.z - .3
            aim(cam, eye, c + out * .1, 40)
        elif view == 'lineup':
            # A fixed camera shared by every seed: one scale for all.
            cam.data.shift_y = .22
            aim(cam, (0, -62, 1.6), (0, 0, 1.6), 70)

    frame('front')
    sc['blackwood_seed'] = str(args.seed)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('blackwood.blend'), compress=True)
    for v in args.views:
        frame(v)
        sc.render.filepath = os.path.abspath(v + '.jpg')
        bpy.ops.render.render(write_still=True)
    print(json.dumps(stats, default=float))


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
