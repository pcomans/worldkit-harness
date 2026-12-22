"""Grow one London plane as an editable Blender scene and optionally render it.

    python -B -u render.py SEED OUTPUT_DIR [--views front side lineup trunk bark foliage head bare barehead]

bare and barehead are the front and head views with the leaves and seed
balls hidden, to judge the wood.
"""
import argparse
import json
import os
import sys
import traceback
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import growth  # noqa: E402
import model   # noqa: E402
import scene   # noqa: E402

VIEWS = ['front', 'side', 'lineup', 'trunk', 'bark', 'foliage', 'head', 'bare', 'barehead']
LINEUP_HEIGHT = 24.     # metres shown top to bottom in every lineup tile
LINEUP_ASPECT = .7


def settings(sc, width, samples, device, aspect=.75):
    sc.render.engine = 'CYCLES'
    sc.cycles.device = device
    if device == 'GPU':
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = .03
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.cycles.transparent_max_bounces = 8
    sc.cycles.use_denoising = True
    sc.render.use_persistent_data = True
    sc.render.resolution_x = width
    sc.render.resolution_y = int(round(width * aspect))
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Base Contrast'


def bounds(tree):
    pts = np.vstack([b.points for b in tree.branches] + [np.array([l[0] for l in tree.leaves])])
    return pts.min(0) - .15, pts.max(0) + .15


def run():
    parser = argparse.ArgumentParser(description='Grow one editable San Francisco London plane.')
    parser.add_argument('seed', type=int)
    parser.add_argument('output', type=Path, help='new directory for this specimen')
    parser.add_argument('--dbh', type=float, help='trunk diameter at breast height, inches (default: drawn from the SF inventory)')
    parser.add_argument('--regime', choices=['natural', 'pollard'], help='pruning regime (default: drawn)')
    parser.add_argument('--width', type=int, default=1600)
    parser.add_argument('--samples', type=int, default=64)
    parser.add_argument('--device', choices=['CPU', 'GPU'], default='CPU', help='Cycles device (GPU: Metal)')
    parser.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    args = parser.parse_args()
    if args.seed < 0 or args.width < 4 or args.samples < 1:
        parser.error('expected seed >= 0, width >= 4 and samples >= 1')
    args.output.mkdir(parents=True, exist_ok=False)
    os.chdir(args.output)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    settings(sc, args.width, args.samples, args.device)

    tree = growth.specimen(args.seed, args.dbh, args.regime)
    rng = np.random.default_rng(np.random.SeedSequence([args.seed, 5]))
    well = scene.street(rng, tree.well, tree.curb, plaza=tree.plaza)
    notes = model.build(tree, args.seed)
    notes['tree_well_m'] = well
    sun = scene.sky(sc)
    cam = scene.camera(sc)
    lo, hi = bounds(tree)
    notes['bounds_m'] = [np.round(lo, 2).tolist(), np.round(hi, 2).tolist()]
    sc['plane_seed'] = args.seed
    sc['plane_regime'] = tree.regime
    sc['plane_dbh_in'] = tree.dbh_in
    Path('tree.json').write_text(json.dumps(notes, indent=2) + '\n')
    print(json.dumps(notes))

    figure = None

    def view(name):
        nonlocal figure
        sc.render.resolution_y = int(round(sc.render.resolution_x * .75))
        if figure is not None:
            figure.hide_render = name != 'lineup'
        bare = name.startswith('bare')
        for key in ('Leaves', 'Seed balls'):
            bpy.data.collections[key].hide_render = bare
        name = {'bare': 'front', 'barehead': 'head'}.get(name, name)
        if name in ('front', 'side'):
            loc, target = scene.frame_whole(lo, hi, 36., 18. if name == 'front' else 108.)
            scene.aim(cam, loc, target, fov=36.)
        elif name == 'lineup':
            if figure is None:
                figure = scene.figure((-1.6, -1.2))
            sc.render.resolution_y = int(round(sc.render.resolution_x / LINEUP_ASPECT))
            scene.aim(cam, (0, -80, LINEUP_HEIGHT / 2 - .4), (0, 0, LINEUP_HEIGHT / 2 - .4), ortho=LINEUP_HEIGHT)
            cam.data.sensor_fit = 'VERTICAL'
        elif name == 'trunk':
            scene.aim(cam, (-.8, -3.1, 1.05), (0, 0, 1.15), fov=46.)
        elif name == 'bark':
            r = tree.dbh / 2
            scene.aim(cam, (-.25, -r - .75, 1.35), (0, 0, 1.4), fov=36.)
        elif name == 'foliage':
            pos = np.array([l[0] for l in tree.leaves])
            low = pos[:, 2] < np.percentile(pos[:, 2], 35)
            front = pos[low][np.argsort(pos[low][:, 1])[:40]]
            target = front[len(front) // 2]
            scene.aim(cam, target + np.array([.25, -1.25, -.45]), target, fov=38.)
        elif name == 'head':
            if tree.knuckles:
                # The whole framework from the pavement: head, arms, knuckles.
                ends = np.array([tree.branches[k].points[-1] for k in tree.knuckles])
                top = tree.branches[0].points[-1]
                target = np.r_[top[:2], (top[2] + ends[:, 2].mean()) / 2]
                reach = float(np.percentile(np.hypot(*(ends[:, :2] - top[:2]).T), 90))
                scene.aim(cam, np.array([top[0] + .5, top[1] - (reach + 1.3) * 1.25, 1.6]), target, fov=58.)
            else:
                # The fork and the first limbs, from the sidewalk.
                fork = min((b.points[0] for b in tree.branches if b.kind == 'limb'), key=lambda p: p[2])
                target = fork + np.array([0., 0., 1.])
                scene.aim(cam, np.array([fork[0] + 1.2, fork[1] - 3.6, 1.6]), target, fov=55.)

    view('front')
    sc.render.filepath = '//front.jpg'
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('London plane.blend'), compress=True)
    for name in args.views:
        view(name)
        sc.render.filepath = os.path.abspath(name + '.jpg')
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        sys.stdout.flush()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
