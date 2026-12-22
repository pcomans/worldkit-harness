"""Grow one editable Indian laurel fig and optionally render views of it."""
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

import model

VIEWS = ['front', 'side', 'trunk', 'bark', 'foliage', 'up', 'lineup']
FIGURE = (1.6, -.62, 0.)
LINEUP_METRES = 15.


def setup(args):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    if args.gpu:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
        # Smaller tiles keep each GPU command short on a shared machine.
        sc.cycles.use_auto_tile = True
        sc.cycles.tile_size = 512
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = args.threads
    sc.cycles.samples = args.samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = .02
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.cycles.transparent_max_bounces = 4
    sc.cycles.use_denoising = True
    sc.render.use_persistent_data = True
    sc.render.resolution_x = args.width
    sc.render.resolution_y = args.width * 3 // 4
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.unit_settings.system = 'METRIC'
    return sc


def lights(sc):
    sc.world = bpy.data.worlds.new('Sky')
    sc.world.use_nodes = True
    nt = sc.world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 3.4
    sky.sun_direction = Vector((.55, -.65, .52)).normalized()
    nt.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 4.5
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 4.4
    sun.data.angle = math.radians(1.2)
    sun.data.color = (1., .93, .84)
    sun.rotation_euler = (-Vector((.55, -.65, .52))).to_track_quat('-Z', 'Y').to_euler()
    return sun


def aim(cam, eye, target):
    cam.location = eye
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()


def frame(name, cam, tree, sc):
    st = tree.stats
    H, W = st['height_m'], max(st['crown_width_m'], st['crown_depth_m'])
    env = tree.envelope
    cx, cy = env.cx, env.cy
    cam.data.type = 'PERSP'
    sc.render.resolution_y = sc.render.resolution_x * 3 // 4
    if name in ('front', 'side'):
        cam.data.sensor_fit = 'VERTICAL'
        cam.data.angle_y = math.radians(36)
        target = Vector((cx, cy, H * .47))
        dist = max(H * 1.12 / (2 * math.tan(math.radians(18))), W * 1.05 / (2 * math.tan(math.radians(24))) + W / 2) + 2
        eye = Vector((cx, cy - dist, 1.65)) if name == 'front' else Vector((cx + dist, cy, 1.65))
        aim(cam, eye, target)
    elif name == 'trunk':
        cam.data.sensor_fit = 'VERTICAL'
        cam.data.angle_y = math.radians(42)
        fork = st['fork_m']
        r = st['dbh_in'] * .0254 / 2
        d = 1.6 + 9 * r + .3 * fork
        h = fork * .62 + .3
        c = Vector([float(np.interp(h, tree.axis[:, 2], tree.axis[:, i])) for i in range(2)] + [h])
        aim(cam, Vector((c.x - d * .6, c.y - d * .8, 1.15)), c)
    elif name == 'bark':
        cam.data.sensor_fit = 'VERTICAL'
        cam.data.angle_y = math.radians(38)
        r = st['dbh_in'] * .0254 / 2
        z = min(st['fork_m'] * .75, 1.35)
        c = Vector([float(np.interp(z, tree.axis[:, 2], tree.axis[:, i])) for i in range(2)] + [z])
        aim(cam, c + Vector((-.55 * (r + .7), -.85 * (r + .7), .15)), c + Vector((0, 0, .03)))
    elif name == 'foliage':
        cam.data.sensor_fit = 'VERTICAL'
        cam.data.angle_y = math.radians(30)
        s = tree.sites
        facing = s['normal'] @ np.array([0, -1., -.15])
        score = facing - .25 * np.abs(s['pos'][:, 2] - (env.under + 1.2)) - .15 * np.abs(s['pos'][:, 0] - cx)
        p = s['pos'][int(np.argmax(score))]
        nrm = s['normal'][int(np.argmax(score))]
        eye = Vector(p + nrm * 1.05 + np.array([.25, 0, -.12]))
        aim(cam, eye, Vector(p + nrm * .12))
    elif name == 'up':
        cam.data.sensor_fit = 'VERTICAL'
        cam.data.angle_y = math.radians(68)
        aim(cam, Vector((.9, -1.5, 1.55)), Vector((-.2, .4, st['clearance_m'] + 2.5)))
    elif name == 'lineup':
        cam.data.type = 'ORTHO'
        cam.data.sensor_fit = 'VERTICAL'
        cam.data.ortho_scale = LINEUP_METRES
        sc.render.resolution_y = sc.render.resolution_x
        aim(cam, Vector((0, -60, LINEUP_METRES / 2 - .4)), Vector((0, 0, LINEUP_METRES / 2 - .4)))


def archive(sc, seed):
    sc['fig_seed'] = seed
    for area in getattr(bpy.context.screen, 'areas', []):
        if area.type == 'VIEW_3D':
            area.spaces.active.region_3d.view_perspective = 'CAMERA'
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('Fig.blend'), compress=True)


def blank(path):
    """True when a saved render is (nearly) black: what a GPU that dropped a
    command buffer writes on its next attempt."""
    img = bpy.data.images.load(path, check_existing=False)
    px = np.empty(len(img.pixels), np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return float(px.reshape(-1, 4)[:, :3].mean()) < .01


def shoot(sc, name):
    """Render one view. A shared Metal GPU can drop a command buffer when the
    machine is busy, and after that it renders black; then this view and the
    rest are rendered on the CPU."""
    for attempt in range(2):
        try:
            bpy.ops.render.render(write_still=True)
            if not blank(sc.render.filepath):
                return
            print(f'{name}: blank render on {sc.cycles.device}', flush=True)
        except RuntimeError as err:
            print(f'{name}: render failed on {sc.cycles.device} ({str(err)[:80]})', flush=True)
        if sc.cycles.device == 'CPU':
            break
        sc.cycles.device = 'CPU'
    raise RuntimeError(f'{name}: no usable render')


def run():
    parser = argparse.ArgumentParser(description='Grow one editable Indian laurel fig.')
    parser.add_argument('seed', type=int)
    parser.add_argument('output', type=Path, help='New directory for this specimen')
    parser.add_argument('--width', type=int, default=1600)
    parser.add_argument('--samples', type=int, default=96)
    parser.add_argument('--threads', type=int, default=4)
    parser.add_argument('--gpu', action='store_true', help='Render with Metal on the GPU')
    parser.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    args = parser.parse_args()
    if args.seed < 0 or args.width < 16 or args.samples < 1:
        parser.error('Expected seed >= 0, width >= 16 and samples >= 1')
    args.output.mkdir(parents=True, exist_ok=False)
    os.chdir(args.output)
    sc = setup(args)
    lights(sc)
    tree = model.make(args.seed, figure_at=FIGURE)
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.name = 'Camera'
    sc.camera = cam
    frame('front', cam, tree, sc)
    stats = dict(tree.stats)
    Path('tree.json').write_text(json.dumps(stats, indent=2, default=float) + '\n')
    print(stats, flush=True)
    archive(sc, args.seed)
    width = args.width
    for name in args.views:
        frame(name, cam, tree, sc)
        sc.render.filepath = os.path.abspath(name + '.jpg')
        shoot(sc, name)
        sc.render.resolution_x = width


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        sys.stdout.flush()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
