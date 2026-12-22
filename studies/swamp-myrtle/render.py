"""Grow one editable swamp myrtle on a San Francisco sidewalk; save and render it."""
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
import skeleton
import surface


def street():
    coll = bpy.data.collections.new('Street')
    bpy.context.scene.collection.children.link(coll)
    well = .55
    # Sidewalk with a square cutout around the trunk.
    xs = [-40, -well, well, 40]
    ys = [skeleton.CURB_Y, -well, well, 4]
    v, f = [], []
    for j, y in enumerate(ys):
        for x in xs:
            v.append((x, y, 0))
    for j in range(3):
        for i in range(3):
            if i == 1 and j == 1:
                continue
            a = j * 4 + i
            f.append((a, a + 1, a + 5, a + 4))
    model.mesh('Sidewalk', v, f, [surface.concrete()], collection=coll)
    # Back apron, curb and road.
    model.mesh('Apron', [(-40, 4, 0), (40, 4, 0), (40, 80, 0), (-40, 80, 0)], [(0, 1, 2, 3)],
               [surface.concrete()], collection=coll)
    cy, rz = skeleton.CURB_Y, skeleton.ROAD_Z
    model.mesh('Curb', [(-40, cy, 0), (40, cy, 0), (40, cy, rz), (-40, cy, rz)], [(0, 3, 2, 1)],
               [surface.concrete()], collection=coll)
    model.mesh('Road', [(-40, -80, rz), (40, -80, rz), (40, cy, rz), (-40, cy, rz)],
               [(0, 1, 2, 3)], [surface.asphalt()], collection=coll)
    # Mulched well, a little below the slab, with sides.
    d = -.05
    model.mesh('Tree well', [(-well, -well, d), (well, -well, d), (well, well, d), (-well, well, d),
                             (-well, -well, 0), (well, -well, 0), (well, well, 0), (-well, well, 0)],
               [(0, 1, 2, 3), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)],
               [surface.soil()], collection=coll)
    return coll


def stakes(coll, tree):
    """Young street trees stand between two wooden stakes, each tied to the
    trunk with a black rubber strap."""
    if tree['plan']['dbh'] > .095:
        return
    rng = np.random.default_rng([tree['plan']['seed'], 9])
    P = np.asarray(tree['graph'].pos)
    kind = tree['graph'].kind
    trunk = [i for i, k in enumerate(kind) if k == 'trunk']
    z = rng.uniform(1.0, 1.3)
    j = trunk[int(np.argmin(np.abs(P[trunk, 2] - z)))]
    c, r = P[j], float(tree['radius'][j])
    wood = surface.stake()
    tie = surface.tie()
    a = rng.uniform(-.4, .4)
    u = np.array([math.cos(a), math.sin(a), 0.])
    side = np.array([-u[1], u[0], 0.])
    for s in (-1, 1):
        foot = s * u * .3
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=.028, depth=2.4, location=(foot[0], foot[1], 1.0))
        ob = bpy.context.object
        ob.name = 'Stake'
        ob.rotation_euler = (rng.normal(0, .015), rng.normal(0, .015), 0)
        ob.data.materials.append(wood)
        for cl in ob.users_collection:
            cl.objects.unlink(ob)
        coll.objects.link(ob)
        # A strap from the stake, looped round the far side of the trunk.
        st = np.array([foot[0], foot[1], z]) - s * u * .028
        toward = math.atan2(*(s * u)[[1, 0]])
        rr = r + .005
        arc = [c + rr * np.array([math.cos(t), math.sin(t), 0.]) for t in
               toward + np.radians(np.linspace(75, 285, 15))]
        path = [st] + [st + (arc[0] - st) * t for t in (.33, .66)] + arc + \
               [arc[-1] + (st - arc[-1]) * t for t in (.33, .66)] + [st]
        verts, faces = [], []
        for p in path:
            verts += [(p[0], p[1], z - .015), (p[0], p[1], z + .015)]
        faces = [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(len(path) - 1)]
        model.mesh('Tie', verts, faces, [tie], collection=coll)


def run():
    ap = argparse.ArgumentParser(description='Grow one editable swamp myrtle.')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='New directory for this specimen')
    ap.add_argument('--dbh', type=float, help='Trunk diameter at breast height, metres (default: drawn from the SF inventory)')
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=64)
    ap.add_argument('--views', nargs='*', choices=['front', 'side', 'trunk', 'bark', 'foliage'], default=[])
    ap.add_argument('--bloom', type=float, default=0., help='Share of terminal flushes in flower, 0-1 (summer); default 0')
    ap.add_argument('--gpu', action='store_true', help='Render with Metal/CUDA/OptiX if available')
    a = ap.parse_args()
    if a.seed < 0 or a.width < 4 or a.samples < 1:
        ap.error('Expected seed >= 0, width >= 4 and samples >= 1')
    a.output.mkdir(parents=True, exist_ok=False)
    os.chdir(a.output)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    if a.gpu:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        for kind in ('METAL', 'OPTIX', 'CUDA'):
            try:
                prefs.compute_device_type = kind
                prefs.get_devices()
                if any(d.type == kind for d in prefs.devices):
                    for d in prefs.devices:
                        d.use = d.type == kind
                    sc.cycles.device = 'GPU'
                    break
            except TypeError:
                continue
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    sc.cycles.samples = a.samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = .03
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.cycles.use_denoising = True
    sc.render.resolution_x = a.width
    sc.render.resolution_y = a.width // 4 * 3
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'

    street()
    if not 0 <= a.bloom <= 1:
        ap.error('Expected 0 <= bloom <= 1')
    tree, stats = model.make(a.seed, a.dbh, a.bloom)
    stakes(bpy.data.collections['Street'], tree)

    sc.world = bpy.data.worlds.new('Sky')
    sc.world.use_nodes = True
    nt = sc.world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 2.6
    sun_dir = Vector((-.55, -1, .95)).normalized()
    sky.sun_direction = sun_dir
    nt.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 5.5
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.data.energy = 5.2
    sun.data.angle = math.radians(1.2)
    sun.data.color = (1, .93, .84)
    sun.rotation_euler = (-sun_dir).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'

    P = np.array(tree['graph'].pos)
    pos = tree['shoots']['pos']
    lo, hi = np.minimum(P.min(0), pos.min(0)), np.maximum(P.max(0), pos.max(0))
    top = hi[2] + .35
    stats['bounds_m'] = [np.round(lo, 2).tolist(), np.round(hi, 2).tolist()]
    sc['myrtle_seed'] = str(a.seed)

    def aim(pt, target, fov):
        cam.data.angle_y = math.radians(fov)
        cam.location = pt
        cam.rotation_euler = (Vector(target) - Vector(pt)).to_track_quat('-Z', 'Y').to_euler()

    def frame(name):
        if name in ('front', 'side'):
            fov = 34
            half = max(top / 2 + .3, (hi[0] - lo[0]) * .375 + .4, (hi[1] - lo[1]) * .375 + .4)
            dist = half / math.tan(math.radians(fov / 2)) * 1.1
            cz = top / 2
            if name == 'front':
                aim((0, -dist, 1.6), (0, 0, cz), fov)
            else:
                aim((dist, 0, 1.6), (0, 0, cz), fov)
        elif name == 'trunk':
            fork = tree['stats']['fork_m']
            span = min(max(fork, 1.1), 2.4) + .7
            fov = 48
            d = span / 2 / math.tan(math.radians(fov / 2)) * 1.05
            aim((-.35 * d, -d, span * .42), (0, 0, span * .47), fov)
        elif name == 'bark':
            z = min(1.25, tree['plan']['crown_base'] - .2)
            r = tree['plan']['dbh'] / 2
            aim((-.25, -(r + .55), z + .05), (0, 0, z), 40)
        elif name == 'foliage':
            pts, dep = tree['shoots']['pos'], tree['shoots']['depth']
            base = tree['plan']['crown_base']
            ok = (dep > .8) & (pts[:, 2] > base + .4) & (pts[:, 2] < base + 1.8)
            if not ok.any():
                ok = dep > .8
            cand = np.flatnonzero(ok)
            i = cand[np.argmin(pts[cand, 1] + .5 * np.abs(pts[cand, 0]))]
            p = pts[i]
            out = Vector((0, -1, -.25)).normalized()
            aim(tuple(Vector(p) + out * 1.1), tuple(p + np.array([0, .15, .05])), 40)

    frame('front')
    Path('tree.json').write_text(json.dumps(stats, indent=2) + '\n')
    print(json.dumps(stats))
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('SwampMyrtle.blend'), compress=True)
    leafy = [ob for ob in bpy.data.objects if ob.name.startswith(('Branches', 'Shoot sites'))]
    for name in a.views:
        frame(name)
        # The bark close-up is lit as in a study: the crown casts no shadow
        # on it, so the bark's own colour reads.
        for ob in leafy:
            ob.visible_shadow = name != 'bark'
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
