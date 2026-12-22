"""Grow one red flowering gum into a new folder: an editable .blend, its
statistics, and optional Cycles views.

    python -B -u render.py SEED OUTPUT_DIR [--views front side trunk foliage lineup]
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

import architecture  # noqa: E402
import model  # noqa: E402
import stage  # noqa: E402
import surface  # noqa: E402
from architecture import FLOWERING, UP, unit  # noqa: E402

VIEWS = ('front', 'side', 'trunk', 'bark', 'foliage', 'fruit', 'lineup')
LINEUP_SCALE = 20.     # m, height and width of every lineup frame


def setup(sc, width, samples, gpu):
    sc.render.engine = 'CYCLES'
    if gpu:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
    else:
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = 4
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = .03
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.cycles.transparent_max_bounces = 4
    sc.render.resolution_x = width
    sc.render.resolution_y = width * 3 // 4
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'


def frame_front(tree, side=False):
    p, env = tree.plan, tree.envelope
    cx, cy = env.center_xy
    R = p.spread / 2
    H = p.height
    half_h = (H + .4) / 2 * 1.12
    half_w = R * 1.15
    fov = math.radians(36)
    aspect = 4 / 3
    d = max(half_h / math.tan(fov / 2), half_w / (math.tan(fov / 2) * aspect)) + R * .6
    target = (cx, cy, H / 2 + .1) if not side else (cx, cy, H / 2 + .1)
    loc = (cx, cy - d, 1.6) if not side else (cx + d, cy, 1.6)
    return loc, target, 36


def crossed(scene, dg, a, b):
    """Whether any surface of the built scene lies on the segment a-b."""
    d = np.asarray(b, float) - a
    L = float(np.linalg.norm(d))
    return scene.ray_cast(dg, Vector(a), Vector(d / L), distance=L)[0]


def blocked(scene, dg, cam, target, keep=.12):
    """Whether a leaf, flower, nut or branch stands between the camera and
    the last `keep` metres before the target, on the sight line or 3 cm
    to either side of it."""
    seg = target - cam
    L = np.linalg.norm(seg)
    if L <= keep:
        return False
    u = seg / L
    side = unit(np.cross(u, UP if abs(u[2]) < .9 else np.r_[1., 0, 0]))
    for off in (np.zeros(3), side, -side, np.cross(u, side), -np.cross(u, side)):
        end = cam + seg * (L - keep) / L + off * .03 * (L - keep) / L
        if crossed(scene, dg, cam, end):
            return True
    return False


def sunlit(scene, dg, p, start=.04):
    """Whether the sun reaches p: nothing of the built scene on the ray
    toward it, from `start` out."""
    sun = stage.sun_direction()
    return not crossed(scene, dg, p + sun * start, p + sun * 15)


def clear_views(order, place):
    """The views of the first three of up to 200 candidates, in order,
    that place() can see clearly; place returns None for the others."""
    views = []
    for i in order[:200]:
        v = place(i)
        if v is not None:
            views.append(v)
            if len(views) == 3:
                break
    return views


def choose(rng, views):
    if not views:
        raise RuntimeError('no unobstructed close-up view among the 200 best candidates')
    cam, target = views[int(rng.integers(0, len(views)))]
    return tuple(cam), tuple(target)


def frame_foliage(tree, rng, scene, dg):
    """A flowering spray in sun on the camera side of the crown surface,
    seen from just outside the crown with nothing in between."""
    S, env = tree.sprays, tree.envelope
    pick = S['kind'] == FLOWERING if (S['kind'] == FLOWERING).any() else np.ones(len(S['kind']), bool)
    pos, dirs = S['pos'][pick], S['dir'][pick]
    out = unit(pos - env.center)
    near = env.sdf(pos) > -.3
    score = -out[:, 1] + 2 * near - .35 * np.abs(pos[:, 2] - (tree.plan.crown_base + 1.8))

    def place(i):
        # Close enough that the flowers fill much of the frame.
        target = pos[i] + dirs[i] * .3
        cam = target + unit(out[i] * .6 + np.r_[0, -1, 0] * .4 + np.r_[0, 0, .15]) * .6
        return None if blocked(scene, dg, cam, target) else (cam, target)

    order = np.argsort(-score)[:200]
    # In sun beyond its own flowers and leaves.
    lit = np.array([sunlit(scene, dg, pos[i] + dirs[i] * .3, start=.3) for i in order], bool)
    return (*choose(rng, clear_views(order[lit], place) or clear_views(order[~lit], place)), 30)


def frame_fruit(tree, rng, scene, dg):
    """Gumnuts hang under the outer foliage: a sunlit cluster at the crown
    edge on the camera side, low if it can be, seen from outside, from the
    sun's side and a little below. Also returns whether the cluster is in
    sun: a crown may shade every one."""
    N, env = tree.fruit, tree.envelope
    if not len(N['pos']):
        return (*frame_foliage(tree, rng, scene, dg), False)
    pos = N['pos']
    out = unit(pos - env.center)
    # Clusters with no thick wood beside them, which would fill the frame.
    wood = tree.radius > .035
    gap = np.array([(np.linalg.norm(tree.pos[wood] - p, axis=1) - tree.radius[wood]).min() for p in pos])
    score = -out[:, 1] + 3 * (env.sdf(pos) > -.4) - .3 * (pos[:, 2] - tree.plan.crown_base) - 10 * (gap < .3)
    order = np.argsort(-score)[:200]
    # The sun on the nuts themselves, which hang about 5 cm along the
    # cluster's direction from its twig.
    lit = np.array([sunlit(scene, dg, pos[i] + N['dir'][i] * .05) for i in order], bool)
    sun = stage.sun_direction()
    toward = unit(np.c_[out[:, :2], np.zeros(len(pos))] + np.r_[sun[:2], 0])

    def place(i):
        # From between the crown's outside and the sun, turned a little
        # either way if leaves or twigs are in the way.
        target = pos[i] + N['dir'][i] * .05
        for turn in (0, .5, -.5):
            for drop in (.2, .5):
                cam = target + unit(architecture.rotate(toward[i], UP, turn) - UP * drop) * .5
                if not blocked(scene, dg, cam, target):
                    return cam, target
        return None

    views = clear_views(order[lit], place)
    in_sun = bool(views)
    return (*choose(rng, views or clear_views(order[~lit], place)), 34, in_sun)


def run():
    ap = argparse.ArgumentParser(description='Grow one editable red flowering gum.')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='new directory for this specimen')
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=96)
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    ap.add_argument('--cpu', action='store_true', help='render on 4 CPU threads instead of the GPU')
    ap.add_argument('--no-street', action='store_true')
    a = ap.parse_args()
    if a.seed < 0 or a.width < 16 or a.samples < 1:
        ap.error('expected seed >= 0, width >= 16 and samples >= 1')
    a.output.mkdir(parents=True, exist_ok=False)
    os.chdir(a.output)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    setup(sc, a.width, a.samples, not a.cpu)
    tree, stats = model.make(a.seed)
    rng = np.random.default_rng([a.seed, 99])
    ground = surface.ground_materials()
    if not a.no_street:
        stage.street(tree, ground, bpy.data.materials['Gum leaves'],
                     bpy.data.collections['Gumnut clusters'], rng, sc.collection)
    people = model.collection('Scale figure', sc.collection)
    stage.figure(ground['figure'], people)
    stage.sky(sc)
    sc['gum_seed'] = str(a.seed)
    cams = {}
    loc, tgt, fov = frame_front(tree)
    cams['front'] = stage.camera(sc, 'Front', loc, tgt, fov=fov)
    loc, tgt, fov = frame_front(tree, side=True)
    cams['side'] = stage.camera(sc, 'Side', loc, tgt, fov=fov)
    d = 2.6 + 3.2 * tree.plan.dbh
    cams['trunk'] = stage.camera(sc, 'Trunk', (-.35 * d, -d, 1.25), (0, 0, tree.plan.bole * .62), fov=52)
    r0 = tree.radius[0]
    bole = tree.pos[tree.chains[0]]
    at = bole[np.argmin(np.abs(bole[:, 2] - 1.12))]
    cams['bark'] = stage.camera(sc, 'Bark', tuple(at + np.r_[.15, -(r0 + .75), .13]), tuple(at), fov=40)
    # Close-ups are framed by casting rays through the built scene.
    dg = bpy.context.evaluated_depsgraph_get()
    loc, tgt, fov = frame_foliage(tree, rng, sc, dg)
    cams['foliage'] = stage.camera(sc, 'Foliage', loc, tgt, fov=fov)
    loc, tgt, fov, stats['fruit_view_sunlit'] = frame_fruit(tree, rng, sc, dg)
    cams['fruit'] = stage.camera(sc, 'Fruit', loc, tgt, fov=fov)
    cams['lineup'] = stage.camera(sc, 'Lineup', (0, -60, LINEUP_SCALE / 2 - .4), (0, 0, LINEUP_SCALE / 2 - .4), ortho=LINEUP_SCALE)
    sc.camera = cams['front']
    Path('tree.json').write_text(json.dumps(stats, indent=1) + '\n')
    print(json.dumps(stats))
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('red-flowering-gum.blend'), compress=True)
    for v in a.views:
        sc.camera = cams[v]
        figure_visible = v in ('front', 'side', 'lineup')
        bpy.data.collections['Scale figure'].hide_render = not figure_visible
        if v == 'lineup':
            sc.render.resolution_x, sc.render.resolution_y = a.width // 2, a.width // 2
        else:
            sc.render.resolution_x, sc.render.resolution_y = a.width, a.width * 3 // 4
        sc.render.filepath = os.path.abspath(v + '.jpg')
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
