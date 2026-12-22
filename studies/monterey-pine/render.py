"""Grow one Monterey pine, save it as an editable .blend and render views.

    python -B -u render.py SEED OUTDIR [--views front side trunk foliage cones ortho]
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

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import model  # noqa: E402

VIEWS = ['front', 'side', 'back', 'trunk', 'foliage', 'cones', 'ortho']


def settings(sc, width, height, samples, gpu):
    sc.render.engine = 'CYCLES'
    if gpu:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.refresh_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
    else:
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = 4
    c = sc.cycles
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = .03
    c.max_bounces = 6
    c.diffuse_bounces = 3
    c.glossy_bounces = 2
    c.transmission_bounces = 4
    c.transparent_max_bounces = 8
    c.use_denoising = True
    c.denoiser = 'OPENIMAGEDENOISE'
    sc.render.resolution_x = width
    sc.render.resolution_y = height
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Base Contrast'


def lighting(sc):
    world = bpy.data.worlds.new('Coastal sky')
    sc.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 3.4
    sky.sun_direction = Vector((-.8, -.45, .58)).normalized()
    nt.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 3.6
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 6.
    sun.data.angle = math.radians(1.2)
    sun.data.color = (1, .93, .84)
    sun.rotation_euler = Vector((-.8, -.45, .58)).to_track_quat('Z', 'Y').to_euler()
    return sun


def bounds(pine):
    pts = np.vstack([l.pts for l in pine.limbs if l.order >= 0] + [np.array([t[0] for t in pine.tufts])])
    return pts.min(0), pts.max(0)


def aim(cam, eye, target):
    cam.location = Vector(eye)
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()


def run():
    ap = argparse.ArgumentParser(description='Grow one editable Monterey pine.')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='New directory for this specimen')
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=96)
    ap.add_argument('--detail', type=float, default=1.)
    ap.add_argument('--cpu', action='store_true')
    ap.add_argument('--no-blend', action='store_true', help='skip the .blend (check renders)')
    ap.add_argument('--ortho-scale', type=float, default=44., help='metres across the ortho view')
    args = ap.parse_args()
    if args.seed < 0:
        ap.error('seed must be >= 0')
    args.output.mkdir(parents=True, exist_ok=False)
    out = args.output.resolve()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    settings(sc, args.width, args.width * 5 // 4, args.samples, not args.cpu)
    sun = lighting(sc)
    pine, info = model.make(args.seed, args.detail)
    model.ground()
    model.litter(pine, args.seed)
    lo, hi = bounds(pine)
    sc['monterey_pine_seed'] = args.seed
    info['bounds_m'] = [np.round(lo, 2).tolist(), np.round(hi, 2).tolist()]
    (out / 'tree.json').write_text(json.dumps(info, indent=2) + '\n')
    print(json.dumps(info))
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.name = 'Camera'
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    H = hi[2]
    W = max(hi[0] - lo[0], hi[1] - lo[1])

    def frame(name):
        cam.data.type = 'PERSP'
        cam.data.angle_y = math.radians(38)
        sc.render.film_transparent = False
        fig = bpy.data.objects.get('Scale figure 1.75 m')
        if fig:
            fig.hide_render = name != 'ortho'
        # The lineup shows trees against nothing; the sheet draws the ground line.
        for ob in ('Ground', 'Needle litter', 'Fallen cones'):
            if ob in bpy.data.objects:
                bpy.data.objects[ob].hide_render = name == 'ortho'
        if name in ('front', 'side', 'back'):
            # Portrait frame: about 31 degrees across, so the crown needs 2 W.
            dist = max(H * 1.75, W * 2.05, 14)
            if name == 'front':
                eye, target = (cx, cy - dist, 1.7), (cx, cy, H * .47)
            elif name == 'back':
                eye, target = (cx, cy + dist, 1.7), (cx, cy, H * .47)
            else:
                eye, target = (cx + dist, cy, 1.7), (cx, cy, H * .47)
            aim(cam, eye, target)
        elif name == 'trunk':
            r = pine.traits['dbh'] / 2
            cam.data.angle_y = math.radians(40)
            aim(cam, (-1.2 - 2 * r, -3.2 - 5 * r, 1.4), (0, 0, 1.6 + 2 * r))
        elif name in ('foliage', 'cones'):
            cam.data.angle_y = math.radians(30 if name == 'foliage' else 22)
            # Out on a limb, well clear of every stem, so the camera
            # in front of it is not inside the wood.
            stem_pts = np.vstack([l.pts for l in pine.limbs if l.order == 0])

            sun_h = np.array([-.8, -.45]) / np.hypot(.8, .45)   # where the sun is (see below)

            def eye_for(p, back, dz):
                out_dir = np.r_[p[:2] - [cx, cy], 0]
                return p + out_dir / (np.linalg.norm(out_dir) + 1e-9) * back + np.array([0, 0, dz])

            def clear(p):
                # Clear of the stems, and on the sunlit side of the crown so
                # the camera, looking back in, sees the subject lit.
                out = p[:2] - [cx, cy]
                lit = np.dot(out, sun_h) > .35 * np.linalg.norm(out)
                return lit and np.min(np.linalg.norm(stem_pts[:, :2] - p[:2], axis=1)) > 2.2
            if name == 'foliage':
                cand = [t for t in pine.tufts if 3 < t[0][2] < H * .55 and clear(t[0])]
                cand = cand or pine.tufts
                p = np.array(min(cand, key=lambda t: t[0][2] - .6 * np.hypot(t[0][0], t[0][1]))[0])
            else:
                cand = [c for c in pine.cones if c[0][2] > 2 and clear(c[0])] or pine.cones
                if not cand:
                    return False
                cand = sorted(cand, key=lambda c: c[0][2] - .5 * np.hypot(c[0][0], c[0][1]))
                # The first cone the camera can see with nothing in between:
                # no wood and no needle tuft on the line of sight.
                wood = np.vstack([np.c_[l.pts, l.rad] for l in pine.limbs])
                tufts = np.array([t[0] for t in pine.tufts])
                p = np.array(cand[0][0])
                for c in cand[:300]:
                    q = np.array(c[0])
                    e = eye_for(q, .9, .1)
                    ray = e + (q - e) * np.linspace(0, .85, 18)[:, None]
                    near_w = wood[np.abs(wood[:, :3] - q).max(1) < 1.5]
                    near_t = tufts[np.abs(tufts - q).max(1) < 1.5]
                    dw = np.linalg.norm(ray[:, None] - near_w[None, :, :3], axis=2) - near_w[None, :, 3]
                    dt = np.linalg.norm(ray[:, None] - near_t[None], axis=2) if len(near_t) else np.full((1, 1), 9.)
                    if (not len(near_w) or dw.min() > .04) and dt.min() > .2:
                        p = q
                        break
            back = 1.6 if name == 'foliage' else .9
            eye = eye_for(p, back, -.15 if name == 'foliage' else .1)
            aim(cam, eye, p)
        elif name == 'ortho':
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = args.ortho_scale * 5 / 4
            sc.render.film_transparent = True
            if not fig:
                model.figure(pine.traits['dbh'] / 2 + 1.4, -1.5)
            aim(cam, (0, -80, args.ortho_scale * 5 / 8), (0, 0, args.ortho_scale * 5 / 8))   # bottom edge at ground level
        # The sun stays behind the camera in each whole-tree view.
        sun.rotation_euler = Vector({'side': (.45, -.8, .58), 'back': (.8, .45, .58)}.get(name, (-.8, -.45, .58))) \
            .to_track_quat('Z', 'Y').to_euler()
        return True

    frame('front')
    if not args.no_blend:
        model.archive(sc, out / 'Monterey pine.blend')
    for name in args.views:
        if frame(name):
            sc.render.filepath = str(out / f'{name}.jpg' if name != 'ortho' else out / 'ortho.png')
            sc.render.image_settings.file_format = 'PNG' if name == 'ortho' else 'JPEG'
            if name == 'ortho':
                sc.render.image_settings.color_mode = 'RGBA'
            bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
