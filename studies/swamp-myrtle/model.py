"""Build one editable swamp myrtle in the open Blender scene."""
from math import pi
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

import shoots
import skeleton
import surface
from skeleton import unit

# How far a shoot on the crown's flank turns its leaves outward, not up.
LIGHT_OUT = 1.2

MAJOR = .016      # limbs thicker than this (radius, m) are fused into one wood mesh


def mesh(name, verts, faces, mats=(), uv=None, attrs=None, collection=None, material_index=None):
    """faces: an (n, k) array or a list of index sequences of any length."""
    me = bpy.data.meshes.new(name)
    v = np.asarray(verts, np.float32).reshape(-1, 3)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.ravel())
    if isinstance(faces, np.ndarray) and faces.ndim == 2:
        loops = faces.ravel()
        starts = np.arange(0, len(loops), faces.shape[1])
    else:
        sizes = np.array([len(f) for f in faces])
        loops = np.concatenate([np.asarray(f) for f in faces]) if len(faces) else np.zeros(0, int)
        starts = np.r_[0, np.cumsum(sizes)[:-1]]
    me.loops.add(len(loops))
    me.loops.foreach_set('vertex_index', loops.astype(np.int32))
    me.polygons.add(len(starts))
    me.polygons.foreach_set('loop_start', starts.astype(np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(starts), bool))
    if uv is not None:
        me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    for k, a in (attrs or {}).items():
        a = np.asarray(a)
        if a.dtype.kind in 'iu':
            me.attributes.new(k, 'INT', 'POINT').data.foreach_set('value', a.astype(np.int32))
        elif a.ndim == 2:
            me.attributes.new(k, 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', a.astype(np.float32).ravel())
        else:
            me.attributes.new(k, 'FLOAT', 'POINT').data.foreach_set('value', a.astype(np.float32))
    for m in mats:
        me.materials.append(m)
    if material_index is not None:
        me.polygons.foreach_set('material_index', np.asarray(material_index, np.int32))
    me.update(calc_edges=True)
    me.validate()
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def upsample(points, radii, k):
    """Cubic Hermite through the skeleton points, k samples per span."""
    b = np.column_stack((points, radii))
    if len(b) < 2:
        return b[:, :3], b[:, 3]
    u = np.linspace(0, len(b) - 1, 1 + k * (len(b) - 1))
    i = np.minimum(u.astype(int), len(b) - 2)
    t = (u - i)[:, None]
    d = np.gradient(b, axis=0) if len(b) > 2 else np.repeat(b[1:] - b[:1], 2, 0)
    p = (b[i] * (2 * t ** 3 - 3 * t ** 2 + 1) + d[i] * (t ** 3 - 2 * t ** 2 + t)
         + b[i + 1] * (-2 * t ** 3 + 3 * t ** 2) + d[i + 1] * (t ** 3 - t ** 2))
    return p[:, :3], p[:, 3]


def rings(centers, rads, n, phase=0., lobes=0., cap=(False, False)):
    """A tube along the centre line, parallel-transported, optionally capped."""
    tan = unit(np.gradient(centers, axis=0))
    t = np.array([1., 0., 0.]) if abs(tan[0, 0]) < .9 else np.array([0., 1., 0.])
    normals = []
    for d in tan:
        t = unit(t - np.dot(t, d) * d)
        normals.append(t)
    normals = np.array(normals)
    side = np.cross(tan, normals)
    a = np.arange(n)[None, :] * (2 * pi / n)
    r = rads[:, None] * np.ones((1, n))
    if lobes:
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(centers, axis=0), axis=1))][:, None]
        r = r * (1 + lobes * (np.sin(3 * a + phase + 1.3 * arc) * .6 + np.sin(5 * a - phase + 2.1 * arc) * .4))
    v = centers[:, None, :] + r[:, :, None] * (np.cos(a)[:, :, None] * normals[:, None, :]
                                               + np.sin(a)[:, :, None] * side[:, None, :])
    v = v.reshape(-1, 3)
    k = len(centers)
    i = np.arange(k - 1)[:, None] * n + np.arange(n)[None, :]
    j = np.where(np.arange(n) == n - 1, i - (n - 1), i + 1)
    faces = [f for f in np.stack([i, j, j + n, i + n], -1).reshape(-1, 4)]
    extra = []
    if cap[0]:
        extra.append(centers[0] - tan[0] * rads[0] * .3)
        c = len(v)
        faces += [np.array([c, (q + 1) % n, q]) for q in range(n)]
    if cap[1]:
        extra.append(centers[-1] + tan[-1] * rads[-1] * .3)
        c = len(v) + len(extra) - 1
        o = (k - 1) * n
        faces += [np.array([c, o + q, o + (q + 1) % n]) for q in range(n)]
    if extra:
        v = np.vstack([v, extra])
    return v, faces


def split(limbs):
    """Divide each limb into its fused, thick part and its thin remainder."""
    major, minor = [], []
    for L in limbs:
        p, r = L['points'], L['radii']
        cut = np.flatnonzero(r < MAJOR)
        cut = len(r) if len(cut) == 0 else int(cut[0])
        if L['child'] and cut <= 1:
            minor.append((p, r, L))
            continue
        if cut >= 2:
            major.append((p[:cut + 1] if cut < len(r) else p, r[:cut + 1] if cut < len(r) else r, L))
        if cut < len(r) - 1:
            s = max(cut - 1, 0)
            minor.append((p[s:], r[s:], L))
    return major, minor


def wood(tree, mat, coll, voxel):
    """Trunk, stems, scaffold limbs and roots fused by a voxel remesh."""
    major, _ = split(tree['limbs'])
    parts, samples, unions = [], [], []
    rng = np.random.default_rng([tree['stats']['seed'], 3])
    for p, r, L in major:
        c, rad = upsample(p, r, 4)
        if L['child']:
            # Flare into the parent: a branch collar instead of a crease.
            s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
            host = tree['radius'][L['ids'][0]]
            # Co-dominant stems meet in a narrow union with little collar; a
            # side limb gets a full collar.
            ratio = rad[min(1, len(rad) - 1)] / host
            flare = .55 * np.clip((.85 - ratio) / .45, 0, 1) + .06
            rad = rad * (1 + flare * np.exp(-np.maximum(s - host, 0) / (1.3 * rad[min(1, len(rad) - 1)])))
            # A co-dominant stem starts inside its parent, below the fork, and
            # grows out of it, so the union splits smoothly instead of
            # showing a knob where two tubes meet.
            if ratio <= .6:
                tuck = .4 * np.clip((ratio - .5) / .1, 0, 1)
                rad = rad * (1 - tuck * np.clip(1 - s / (1.5 * host), 0, 1))
            else:
                G = tree['graph']
                h0 = L['ids'][0]
                below = np.asarray(G.pos[G.parent[h0]]) if G.parent[h0] >= 0 else c[0] - [0, 0, 1]
                axis = c[0] - below
                axis /= max(np.linalg.norm(axis), 1e-6)
                c = np.vstack([c[0] - axis * 2.5 * host, c[0] - axis * host, c])
                rad = np.r_[min(.75 * host, rad[0]), min(.85 * host, rad[0]), rad]
                # Fill the crotch so the stems swell out of one trunk.
                out = c[3] - c[2]
                out /= max(np.linalg.norm(out), 1e-6)
                mid = axis + out
                mid /= max(np.linalg.norm(mid), 1e-6)
                # It starts inside the trunk's end and covers it, so neither
                # the trunk's end nor the filler shows a ledge.
                fc = c[2] + np.outer(np.linspace(-.6, 1.4, 6), mid) * host
                fr = host * np.array([.9, 1., .97, .92, .82, .7])
                parts.append(rings(fc, fr, 32, rng.uniform(0, 6), .03, cap=(True, True)))
                samples.append((fc, fr))
                unions.append((c[2] + mid * .4 * host, host))
        n = int(np.clip(2 * pi * rad.max() / .008, 14, 56))
        lobes = .05 if L['level'] == 0 else .025
        parts.append(rings(c, rad, n, rng.uniform(0, 6), lobes, cap=(True, True)))
        samples.append((c, rad))
    for R in tree['roots']:
        c, rad = upsample(R['points'], R['radii'], 4)
        c = np.vstack([[0, 0, .15], c])
        rad = np.r_[rad[0], rad]
        parts.append(rings(c, rad, 20, rng.uniform(0, 6), .06, cap=(True, True)))
        samples.append((c, rad))
    verts, faces, off = [], [], 0
    for v, f in parts:
        verts.append(v)
        faces += [x + off for x in f]
        off += len(v)
    ob = mesh('Wood', np.vstack(verts), faces, [mat], collection=coll)
    m = ob.modifiers.new('Fuse', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = voxel
    m.adaptivity = 0
    m.use_smooth_shade = True
    bpy.context.view_layer.objects.active = ob
    with bpy.context.temp_override(object=ob, active_object=ob):
        bpy.ops.object.modifier_apply(modifier='Fuse')
    # Cut away what lies deep under the street.
    me = ob.data
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -.12], context='VERTS')
    bm.to_mesh(me)
    bm.free()
    if unions:
        smooth_unions(me, unions)
    # Per-vertex radius from the nearest skeleton sample, for the bark.
    centers = np.vstack([c for c, _ in samples])
    rads = np.concatenate([r for _, r in samples])
    kd = KDTree(len(centers))
    for i, c in enumerate(centers):
        kd.insert(c, i)
    kd.balance()
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    near = np.array([kd.find(c)[1] for c in co])
    radius = rads[near]
    scar = np.zeros(len(co))
    nrm = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('normal', nrm)
    nrm = nrm.reshape(-1, 3)
    P = np.array(tree['graph'].pos)
    for s in tree['scars']:
        c = P[s['node']]
        tr = tree['radius'][s['node']]
        spot = c + skeleton.azimuth(s['azimuth']) * tr
        rel = co - spot
        tang = skeleton.azimuth(s['azimuth'] + np.pi / 2)
        h, v = rel @ tang, rel[:, 2]
        h, v = h * np.cos(s['tilt']) - v * np.sin(s['tilt']), h * np.sin(s['tilt']) + v * np.cos(s['tilt'])
        # A lens: narrowing to points above and below.
        vv = v / (s['size'] * s['stretch'])
        lens = np.maximum(1 - vv ** 2, .03)
        d = np.sqrt(vv ** 2 + (h / (s['size'] * lens)) ** 2)
        d[np.abs(rel @ skeleton.azimuth(s['azimuth'])) > tr] = 9
        val = np.clip(1 - d, 0, 1) * s['open']
        scar = np.maximum(scar, val)
        # A callus roll around a slightly sunken wound.
        lift = s['size'] * (.12 * np.exp(-((d - .75) / .16) ** 2) - .08 * (d < .62) * s['open'])
        co += nrm * lift[:, None]
    me.vertices.foreach_set('co', co.ravel())
    me.attributes.new('girth', 'FLOAT', 'POINT').data.foreach_set('value', radius.astype(np.float32))
    me.attributes.new('scar', 'FLOAT', 'POINT').data.foreach_set('value', scar.astype(np.float32))
    me.update()
    return ob


def smooth_unions(me, unions, rounds=80):
    """Relax the fused surface around co-dominant unions, so two stems
    flow into one trunk without a crease."""
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3).astype(float)
    e = np.empty(len(me.edges) * 2, np.int32)
    me.edges.foreach_get('vertices', e)
    e = e.reshape(-1, 2)
    w = np.zeros(len(co))
    for p, host in unions:
        w = np.maximum(w, .6 * np.exp(-(np.linalg.norm(co - p, axis=1) / (1.6 * host)) ** 2))
    deg = np.bincount(e.ravel(), minlength=len(co)).astype(float)
    live = w > .01
    for k in range(rounds):
        acc = np.zeros_like(co)
        np.add.at(acc, e[:, 0], co[e[:, 1]])
        np.add.at(acc, e[:, 1], co[e[:, 0]])
        lap = acc / np.maximum(deg, 1)[:, None] - co
        # Taubin's shrink-free pair of steps.
        f = 1. if k % 2 == 0 else -1.04
        co[live] += (f * w[live])[:, None] * lap[live]
    me.vertices.foreach_set('co', co.astype(np.float32).ravel())
    me.update()


def twigs(tree, mat, coll):
    _, minor = split(tree['limbs'])
    verts, faces, radius, off = [], [], [], 0
    for p, r, L in minor:
        if len(p) < 2:
            continue
        c, rad = upsample(p, r, 3)
        n = 8 if rad.max() > .01 else 6 if rad.max() > .005 else 5
        v, f = rings(c, rad, n)
        verts.append(v)
        faces.append(np.asarray(f) + off)
        radius.append(np.repeat(rad, n))
        off += len(v)
    return mesh('Branches', np.vstack(verts), np.vstack(faces), [mat],
                attrs={'girth': np.concatenate(radius)}, collection=coll)


def foliage(tree, leaf, stem, flower, coll, hidden, bloom=0.):
    protos = shoots.prototypes(12, bloom)
    objs = []
    for i, p in enumerate(protos):
        ob = mesh(f'Shoot {i:02d}', p['verts'], p['faces'], [leaf, stem, flower], uv=p['uv'],
                  attrs=p['attr'], collection=hidden, material_index=p['material'])
        objs.append(ob)
    sh = tree['shoots']
    pos, dirs, dep = sh['pos'], sh['dirs'], sh['depth']
    rng = np.random.default_rng([tree['stats']['seed'], 4])
    style = np.where(dep > .9, 1, np.where(dep < .7, 2, 0))
    style = np.where(rng.random(len(dep)) < .3, rng.integers(0, 3, len(dep)), style)
    proto = style + 3 * rng.integers(0, 4, len(dep))
    # A shoot turns its leaves' upper sides to the light: up, and outward on
    # the crown's flanks, so the crown shows glossy tops from outside.
    env = tree['env']
    out = pos - env.centre(pos[:, 2] * 0 + env.cz)
    out[:, 2] = 0
    out /= np.maximum(np.linalg.norm(out, axis=1), 1e-6)[:, None]
    ups = np.array([0, 0, 1.]) + LIGHT_OUT * out * np.clip((dep - .5) / .4, 0, 1)[:, None]
    rot, scale = [], []
    for d, up, k in zip(dirs, ups, sh['scale']):
        z = Vector(d).normalized()
        y = Vector(up) - z * z.dot(Vector(up))
        if y.length < 1e-4:
            y = z.orthogonal()
        y.normalize()
        q = Matrix((y.cross(z), y, z)).transposed().to_quaternion()
        q = q @ Matrix.Rotation(rng.normal(0, .35), 4, 'Z').to_quaternion()
        rot.append(q.to_euler())
        scale.append(k * rng.uniform(.85, skeleton.SHOOT_SCALE))
    ob = mesh('Shoot sites', pos, [], attrs={'proto': proto.astype(np.int32),
                                             'rot': np.array(rot, np.float32),
                                             'scale': np.array(scale, np.float32)}, collection=coll)
    group = bpy.data.node_groups.new('Leafy shoots', 'GeometryNodeTree')
    group.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    group.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N, link = group.nodes.new, group.links.new
    gi, go = N('NodeGroupInput'), N('NodeGroupOutput')
    info = N('GeometryNodeCollectionInfo')
    info.inputs['Collection'].default_value = hidden
    info.inputs['Separate Children'].default_value = True
    info.inputs['Reset Children'].default_value = True
    inst = N('GeometryNodeInstanceOnPoints')
    link(gi.outputs[0], inst.inputs['Points'])
    link(info.outputs[0], inst.inputs['Instance'])
    inst.inputs['Pick Instance'].default_value = True
    for name, dtype, sock in (('proto', 'INT', 'Instance Index'), ('rot', 'FLOAT_VECTOR', 'Rotation'),
                              ('scale', 'FLOAT', 'Scale')):
        a = N('GeometryNodeInputNamedAttribute')
        a.data_type = dtype
        a.inputs['Name'].default_value = name
        link(a.outputs[0], inst.inputs[sock])
    link(inst.outputs[0], go.inputs[0])
    ob.modifiers.new('Shoots', 'NODES').node_group = group
    return ob, sum(p['leaves'] for p in protos) / len(protos)


def make(seed, dbh=None, bloom=0.):
    tree = skeleton.grow(seed, dbh)
    sc = bpy.context.scene
    coll = bpy.data.collections.new('Swamp myrtle')
    sc.collection.children.link(coll)
    hidden = bpy.data.collections.new('Shoot prototypes')
    sc.collection.children.link(hidden)
    hidden.hide_render = True
    hidden.hide_viewport = True
    bark = surface.bark()
    voxel = float(np.clip(tree['plan']['dbh'] / 40, .0035, .006))
    w = wood(tree, bark, coll, voxel)
    t = twigs(tree, bark, coll)
    s, mean = foliage(tree, surface.leaf(tree['plan']['tint']), surface.stem(), surface.flower(),
                      coll, hidden, bloom)
    stats = dict(tree['stats'])
    stats['leaves_est'] = int(mean * stats['shoots'])
    stats['temporary_shoots'] = int(tree['shoots']['temporary'].sum())
    stats['wood_faces'] = len(w.data.polygons)
    stats['voxel_m'] = round(voxel, 4)
    stats['tint'] = round(tree['plan']['tint'], 3)
    stats['bloom'] = bloom
    sc['myrtle_seed'] = int(seed)
    return tree, stats
