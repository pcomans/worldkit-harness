"""Grow one editable Victorian box and optionally render it with Cycles.

    python -B -u render.py SEED OUTPUT_DIR [--views front side trunk foliage]

OUTPUT_DIR must be new. It receives VictorianBox.blend (the editable scene,
seed stored as the scene property victorian_box_seed), tree.json (structure
statistics) and one JPEG per requested view.
"""
import argparse
import json
import math
import os
import sys
import traceback
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import model  # noqa: E402

VIEWS = ['front', 'side', 'trunk', 'foliage']


def setup(sc, width, samples, device, aspect=(4, 3)):
    sc.render.engine = 'CYCLES'
    if device == 'GPU':
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type == 'METAL']
        if not gpus:
            raise SystemExit('--device GPU asked for, but Cycles lists no Metal device')
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
    else:
        sc.cycles.device = 'CPU'
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = 4
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = .02
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.cycles.sample_clamp_indirect = 4.
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    sc.render.resolution_x = width
    sc.render.resolution_y = width*aspect[1]//aspect[0]
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'


def lighting(sc, sun_dir=(-.55, -1., .95)):
    """Bright overcast-free San Francisco afternoon: sky dome and a sun."""
    world = bpy.data.worlds.new('Sky')
    sc.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 2.6
    sky.sun_direction = Vector(sun_dir).normalized()
    nt.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 3.4
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 3.9
    sun.data.angle = math.radians(.6)
    sun.data.color = (1., .93, .84)
    sun.rotation_euler = (-Vector(sun_dir)).to_track_quat('-Z', 'Y').to_euler()
    return sun


def camera(sc):
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.name = 'Camera'
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'
    return cam


def aim(cam, at, look, fov):
    cam.location = Vector(at)
    cam.rotation_euler = (Vector(look) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.angle_y = math.radians(fov)


def frame_view(name, cam, tree, stats):
    lo, hi = map(np.array, stats['crown_bounds_m'])
    top = hi[2] + .35
    cx, cy = (lo[0]+hi[0])/2, (lo[1]+hi[1])/2
    half_w = max(hi[0]-lo[0], hi[1]-lo[1])/2 + .5
    fov = 32.
    # Fit height (ground to crown top) and width in a 4:3 frame from eye level.
    need = max(top/2*1.12, half_w*.75*1.12)
    dist = max(need/math.tan(math.radians(fov/2)), 9.)
    target = (cx, cy, top/2)
    if name == 'front':
        aim(cam, (cx, cy - dist, 1.6), target, fov)
    elif name == 'side':
        aim(cam, (cx + dist, cy, 1.6), target, fov)
    elif name == 'trunk':
        fork = stats['fork_m']
        h = max(fork + .5, 2.)
        aim(cam, (.3, -2.1 - .02*stats['dbh_in'], 1.0), (0, 0, h*.47), 2*math.degrees(math.atan(h*.6/2.2)))
    elif name == 'foliage':
        # A sunlit lump on the street side of the crown, seen from a little
        # over a metre away at its own height (as from an upstairs window).
        ros = np.array([p for p, d, age, f in tree['rosettes'] if age == 0])
        mid = lo[2] + .45*(hi[2]-lo[2])
        score = -ros[:, 1] - .8*np.abs(ros[:, 2] - mid) - .5*np.abs(ros[:, 0] - cx - .8)
        p = ros[np.argmax(score)]
        aim(cam, p + np.array([-.35, -1.3, .25]), p + np.array([0, .25, -.05]), 38.)


def run():
    ap = argparse.ArgumentParser(description='Grow one editable Victorian box (Pittosporum undulatum).')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='New directory for this specimen')
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    ap.add_argument('--width', type=int, default=1800)
    ap.add_argument('--samples', type=int, default=96)
    ap.add_argument('--device', choices=['GPU', 'CPU'], default='GPU')
    a = ap.parse_args()
    if a.seed < 0 or a.width < 16 or a.samples < 1:
        ap.error('expected seed >= 0, width >= 16, samples >= 1')
    a.output.mkdir(parents=True, exist_ok=False)
    os.chdir(a.output)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    setup(sc, a.width, a.samples, a.device)
    stats, coll, tree = model.make(a.seed)
    model.sidewalk(model.collection('Sidewalk'))
    ys = np.array([p[1] for p, *_ in tree['rosettes']])
    model.facade(model.collection('Street'), max(3.4, float(ys.max()) + .5), a.seed)
    lighting(sc)
    cam = camera(sc)
    sc['victorian_box_seed'] = a.seed
    Path('tree.json').write_text(json.dumps(stats, indent=2) + '\n')
    print(json.dumps(stats))
    frame_view('front', cam, tree, stats)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('VictorianBox.blend'), compress=True)
    for name in a.views:
        frame_view(name, cam, tree, stats)
        sc.render.filepath = os.path.abspath(name + '.jpg')
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    try:
        run()
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
