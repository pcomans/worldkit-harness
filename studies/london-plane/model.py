"""Turn a growth.specimen into an editable Blender scene: bark tubes with
pruning cuts, pollard knuckles, instanced leaves and seed balls."""
from math import pi

import bpy
import numpy as np

import growth
import leaf
import materials




def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def value_noise(p, seed, octaves=3):
    """Smooth 3-D value noise in -1..1 (fractal sum of trilinear lattice
    noise), for bulges and lumps baked into the wood mesh."""
    p = np.asarray(p, float)
    total, amp, norm = np.zeros(len(p)), 1., 0.
    for o in range(octaves):
        q = p * 2 ** o + o * 17.3
        i = np.floor(q).astype(np.int64)
        f = q - i
        f = f * f * (3 - 2 * f)

        def h(dx, dy, dz):
            k = ((i[:, 0] + dx) * 73856093) ^ ((i[:, 1] + dy) * 19349663) ^ ((i[:, 2] + dz) * 83492791) ^ (seed * 2654435761 + o)
            k = (k ^ (k >> 13)) * 1274126177
            return ((k ^ (k >> 16)) & 0xffff) / 32767.5 - 1
        x0 = h(0, 0, 0) * (1 - f[:, 0]) + h(1, 0, 0) * f[:, 0]
        x1 = h(0, 1, 0) * (1 - f[:, 0]) + h(1, 1, 0) * f[:, 0]
        x2 = h(0, 0, 1) * (1 - f[:, 0]) + h(1, 0, 1) * f[:, 0]
        x3 = h(0, 1, 1) * (1 - f[:, 0]) + h(1, 1, 1) * f[:, 0]
        y0 = x0 * (1 - f[:, 1]) + x1 * f[:, 1]
        y1 = x2 * (1 - f[:, 1]) + x3 * f[:, 1]
        total += amp * (y0 * (1 - f[:, 2]) + y1 * f[:, 2])
        norm += amp
        amp *= .5
    return total / norm


def collection(name, parent=None, hidden=False):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in (parent or bpy.context.scene.collection).children:
        (parent or bpy.context.scene.collection).children.link(c)
    c.hide_render = hidden
    return c


def make_mesh(name, verts, polys, mats=None, materials_=(), point_attrs=None,
              uv=None, coll=None):
    """polys: list of index sequences (any size). Attributes are per vertex."""
    me = bpy.data.meshes.new(name)
    verts = np.asarray(verts, np.float32)
    sizes = np.fromiter((len(p) for p in polys), np.int32, len(polys))
    loops = np.concatenate([np.asarray(p, np.int32) for p in polys]) if len(polys) else np.zeros(0, np.int32)
    me.vertices.add(len(verts))
    me.vertices.foreach_set('co', verts.ravel())
    if len(polys):
        me.loops.add(len(loops))
        me.loops.foreach_set('vertex_index', loops)
        me.polygons.add(len(polys))
        me.polygons.foreach_set('loop_start', np.r_[0, np.cumsum(sizes)[:-1]].astype(np.int32))
        me.polygons.foreach_set('use_smooth', np.ones(len(polys), bool))
    for m in materials_:
        me.materials.append(m)
    if mats is not None:
        me.polygons.foreach_set('material_index', np.asarray(mats, np.int32))
    if uv is not None:
        me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    for key, values in (point_attrs or {}).items():
        values = np.asarray(values, np.float32)
        kind = 'FLOAT_VECTOR' if values.ndim == 2 else 'FLOAT'
        a = me.attributes.new(key, kind, 'POINT')
        a.data.foreach_set('vector' if kind == 'FLOAT_VECTOR' else 'value', values.ravel())
    me.update(calc_edges=True)
    me.validate(clean_customdata=False)
    ob = bpy.data.objects.new(name, me)
    (coll or bpy.context.scene.collection).objects.link(ob)
    return ob


# -- wood ------------------------------------------------------------------

def resample(points, radii, trunk):
    seg = np.linalg.norm(np.diff(points, axis=0), axis=1)
    arc = np.r_[0, np.cumsum(seg)]
    s, out = 0., [0.]
    while s < arc[-1]:
        r = np.interp(s, arc, radii)
        # The trunk is meshed finely enough to carry displaced bark plates.
        step = .011 if trunk else np.clip(r * 1.1, .012, .07)
        s += step
        out.append(min(s, arc[-1]))
    t = np.array(out)
    if len(t) > 2 and t[-1] - t[-2] < 1e-4:
        t = t[:-1]
    if len(t) < 2:
        t = np.array([0., arc[-1]])
    p = np.stack([np.interp(t, arc, points[:, k]) for k in range(3)], 1)
    for _ in range(4):
        p[1:-1] = .25 * p[:-2] + .5 * p[1:-1] + .25 * p[2:]
    return p, np.interp(t, arc, radii), t


def tube(points, radii, sides, end, rng, kind, offset, rough_of, collar=.22):
    trunk = kind == 'trunk'
    c, r, s = resample(points, radii, trunk)
    n = len(c)
    tan = unit(np.gradient(c, axis=0))
    ref = np.array([1., 0, 0]) if abs(tan[0, 0]) < .9 else np.array([0., 1, 0])
    normals = []
    t = ref
    for d in tan:
        t = unit(t - np.dot(t, d) * d)
        normals.append(t)
    normals = np.array(normals)
    binormals = np.cross(tan, normals)
    a = np.linspace(0, 2 * pi, sides, endpoint=False) + rng.uniform(0, 2 * pi)
    rr = np.repeat(r[:, None], sides, 1)
    if collar and kind != 'trunk':
        rr *= (1 + collar * np.exp(-s / (1.4 * r[0] + 1e-4)))[:, None]
    if trunk:
        z = c[:, 2]
        # Root buttresses that run up into the bell of the flare, and the
        # bole's own bulges, flutes and old branch scars.
        k = int(rng.integers(4, 7))
        phase = rng.uniform(0, 2 * pi, 3)
        lobes = np.maximum(0, np.cos(k * (a[None] + .15 * np.sin(2 * a[None] + phase[0])) + phase[1])) ** 2
        flare = np.exp(-(np.maximum(z, 0) / .6) ** 1.5)[:, None]
        rr *= 1 + .2 * flare * lobes
        unit_ring = np.stack([np.cos(a)[None].repeat(n, 0), np.sin(a)[None].repeat(n, 0),
                              z[:, None].repeat(sides, 1)], -1).reshape(-1, 3)
        seed = int(rng.integers(1 << 20))
        bulge = value_noise(unit_ring * [1.3, 1.3, 2.2], seed, 3).reshape(n, sides)
        flute = value_noise(unit_ring * [3.5, 3.5, .9], seed + 1, 2).reshape(n, sides)
        rr *= 1 + .05 * bulge + .03 * flute
    elif kind in ('limb', 'leader', 'arm'):
        rr *= 1 + .03 * np.sin(3 * a[None] + 4 * s[:, None] / max(r[0] * 8, .3))
    ring = (c[:, None] + rr[..., None] * (np.cos(a)[None, :, None] * normals[:, None]
                                          + np.sin(a)[None, :, None] * binormals[:, None]))
    verts = ring.reshape(-1, 3)
    co = np.stack([np.repeat(r[:, None], sides, 1) * np.cos(a)[None],
                   np.repeat(r[:, None], sides, 1) * np.sin(a)[None],
                   np.repeat(s[:, None] + offset, sides, 1)], -1).reshape(-1, 3)
    if trunk:
        # The trunk's bark coordinates are its world position, so they run
        # on without a seam into a pollard's head (meshed separately).
        co = verts.copy()
    girth = np.repeat(r, sides)
    rough = rough_of(verts, girth)
    capr = np.zeros(len(verts))
    i = np.arange(n - 1)[:, None] * sides + np.arange(sides)[None]
    j = np.arange(n - 1)[:, None] * sides + (np.arange(sides)[None] + 1) % sides
    quads = np.stack([i, j, j + sides, i + sides], -1).reshape(-1, 4)
    polys = list(quads)
    mats = [0] * len(quads)
    last = (n - 1) * sides + np.arange(sides)
    extra_v, extra_co, extra_g, extra_r, extra_c = [], [], [], [], []
    base = len(verts)
    if end == 'cut':
        # A roll of wound wood around a flat, weathered face.
        callus = c[-1] + tan[-1] * r[-1] * .1 + (ring[-1] - c[-1]) * .8
        extra_v += [callus, c[-1][None] - tan[-1] * r[-1] * .03]
        extra_co += [co[last] * [.8, .8, 1], co[last][:1] * 0 + [0, 0, s[-1] + offset]]
        extra_g += [np.full(sides, r[-1]), [r[-1]]]
        extra_r += [rough[last], rough[last][:1]]
        extra_c += [np.full(sides, .85), [0.]]
        k = np.arange(sides)
        kn = (k + 1) % sides
        cal = base + k
        for q in zip(last, last[kn], cal[kn], cal):
            polys.append(np.array(q))
            mats.append(1)
        centre = base + sides
        for q in zip(cal, cal[kn], np.full(sides, centre)):
            polys.append(np.array(q))
            mats.append(1)
        capr[last] = 1.
    else:
        apex = c[-1] + tan[-1] * r[-1] * (.6 if end == 'tip' else .2)
        extra_v += [apex[None]]
        extra_co += [co[last][:1] * 0 + [0, 0, s[-1] + offset + r[-1]]]
        extra_g += [[r[-1]]]
        extra_r += [rough[last][:1]]
        extra_c += [[0.]]
        kn = (np.arange(sides) + 1) % sides
        for q in zip(last, last[kn], np.full(sides, base)):
            polys.append(np.array(q))
            mats.append(0)
    verts = np.vstack([verts] + [np.atleast_2d(v) for v in extra_v])
    co = np.vstack([co] + [np.atleast_2d(v) for v in extra_co])
    girth = np.concatenate([girth] + [np.asarray(v, float) for v in extra_g])
    rough = np.concatenate([rough] + [np.asarray(v, float) for v in extra_r])
    capr = np.concatenate([capr] + [np.asarray(v, float) for v in extra_c])
    return verts, polys, mats, co, girth, rough, capr


def bark_rule(tree, rng):
    """Old trunks, pollards too, turn rough and scaly from the base up to
    head height (1.5-2.5 m on the oldest), in tongues; young ones stay
    smooth. Sets tree.rough_of(points, girth) -> 0..1."""
    age = float(np.clip((tree.dbh_in - 9) / 12, 0, 1))
    roughness = age * rng.uniform(.75, 1.2)
    rough_top = .4 + age * rng.uniform(1.1, 2.1)
    tree.notes.update(rough_bark=round(roughness, 2), rough_bark_to_m=round(rough_top, 2))

    def rough_of(v, girth):
        z = v[:, 2]
        big = np.clip((girth - .05) / .12, 0, 1)
        return np.clip(roughness * (1.3 - z / rough_top) * big, 0, 1)
    tree.rough_of = rough_of


def head_base(tree):
    """Height where a pollard's head (meshed as one body with its arms and
    knuckles) takes over from the trunk tube; None for other trees."""
    if tree.regime != 'pollard':
        return None
    trunk = tree.branches[0]
    return float(trunk.points[-1, 2] - .35)


def wood(tree, rng, mats, coll):
    """All branches as one mesh: bark (material 0) and pruning cuts (1)."""
    V, P, M, CO, G, R, C = [], [], [], [], [], [], []
    count = 0
    rough_of = tree.rough_of
    head = head_base(tree)
    for bi, b in enumerate(tree.branches):
        if head is not None and b.kind == 'arm':
            continue        # part of the pollard head
        if head is not None and b.kind == 'trunk':
            # The trunk tube runs a little way into the head, which takes
            # over from there.
            keep = b.points[:, 2] < head + .25
            keep[:2] = True
            b = growth.Branch(b.points[keep], b.parent, b.at, b.level, b.kind, b.end, b.radii[keep])
        rmax = float(b.radii.max())
        edge = np.clip(rmax * .22, .0035, .018)
        if b.kind == 'trunk':
            edge = .009
        sides = int(np.clip(round(2 * pi * rmax / edge), 5, 320 if b.kind == 'trunk' else 64))
        # A branch collar swells where a small branch leaves; a codominant
        # limb as thick as its parent runs on without one.
        ratio = b.radii[0] / tree.branches[b.parent].radii[b.at] if b.parent >= 0 else 1.
        v, p, m, co, g, r, c = tube(b.points, b.radii, sides, b.end, rng, b.kind,
                                    rng.uniform(0, 50), rough_of,
                                    collar=.22 * float(np.clip((.85 - ratio) / .35, 0, 1)))
        V.append(v)
        P.extend(q + count for q in p)
        M.extend(m)
        CO.append(co)
        G.append(g)
        R.append(r)
        C.append(c)
        count += len(v)
    ob = make_mesh('Plane wood', np.vstack(V), P, M, mats,
                   {'barkco': np.vstack(CO), 'girth': np.concatenate(G),
                    'rough': np.concatenate(R), 'capr': np.concatenate(C)}, coll=coll)
    return ob


# -- pollard head ------------------------------------------------------------

def head(tree, rng, mat, coll):
    """A pollard's head as one body: the top of the trunk, the arms and
    their knuckles, as a union of spheres meshed through a volume, so the
    arms swell out of the trunk and the knuckles out of the arms in the
    same bark. Arms carry old knuckles where they fork (earlier cycles of
    cutting) and bulges along their length; each end is a lumpy fist of
    wound wood where the sprouts are cut back every winter."""
    z0 = head_base(tree)
    if z0 is None:
        return None
    S, R, G, K = [], [], [], []       # centre, sphere radius, wood radius, knuckle weight

    def along(points, radii, start=0., grow=None):
        seg = np.linalg.norm(np.diff(points, axis=0), axis=1)
        arc = np.r_[0, np.cumsum(seg)]
        s = start
        while s <= arc[-1]:
            c = np.array([np.interp(s, arc, points[:, k]) for k in range(3)])
            r = float(np.interp(s, arc, radii))
            yield s, arc[-1], c, r
            s += max(.25 * r, .006)

    trunk = tree.branches[0]
    for s, length, c, r in along(trunk.points, trunk.radii):
        if c[2] < z0:
            continue
        # Grows out of the tube over a short band at the top of the trunk.
        t = np.clip((c[2] - z0) / .2, 0, 1)
        S.append(c), R.append(r * (.9 + .18 * t * t * (3 - 2 * t))), G.append(r), K.append(0.)
    ends = set(tree.knuckles)
    for bi, b in enumerate(tree.branches):
        if b.kind != 'arm':
            continue
        axis_end = unit(b.points[-1] - b.points[-2])
        nxt = rng.uniform(.25, .5)
        for s, length, c, r in along(b.points, b.radii):
            # Swelling into the knuckle over the last 0.4 m.
            w = np.clip(1 - (length - s) / .4, 0, 1) if bi in ends else 0.
            S.append(c), R.append(r * (1 + .3 * w * w)), G.append(r), K.append(.5 * w * w)
            if nxt < s < length - .2:
                # A bulge along the arm, one side swollen.
                i = min(int(np.searchsorted(np.r_[0, np.cumsum(np.linalg.norm(np.diff(b.points, axis=0), axis=1))], s)), len(b.points) - 1)
                ax = unit(b.points[min(i, len(b.points) - 1)] - b.points[max(i - 1, 0)])
                side = unit(np.cross(ax, rng.normal(0, 1, 3)))
                S.append(c + side * r * rng.uniform(.25, .5)), R.append(r * rng.uniform(.55, .8)), G.append(r), K.append(.15)
                nxt = s + rng.uniform(.3, .7)
        end, r_end = b.points[-1], float(b.radii[-1])
        arm_children = [c for c in b.children if tree.branches[c].kind == 'arm']
        if arm_children:
            # An old knuckle where the arm was cut back in an earlier
            # cycle and its regrowth became the next order of arms.
            size = r_end * rng.uniform(1.15, 1.4)
            S.append(end), R.append(size), G.append(r_end), K.append(.6)
            for j in range(int(rng.integers(4, 9))):
                d = unit(rng.normal(0, 1, 3) + axis_end * .4)
                S.append(end + d * size * rng.uniform(.35, .7)), R.append(size * rng.uniform(.4, .7)), G.append(r_end), K.append(.6)
        if bi in ends:
            size = r_end * rng.uniform(1.45, 1.9)
            S.append(end + axis_end * size * .15), R.append(size), G.append(r_end), K.append(1.)
            for j in range(int(rng.integers(10, 22))):
                d = unit(rng.normal(0, 1, 3) + axis_end * 1.1 + growth.UP * .5)
                S.append(end + axis_end * size * .2 + d * size * rng.uniform(.35, .85))
                R.append(size * rng.uniform(.32, .65)), G.append(r_end), K.append(1.)
            for c in b.children:
                child = tree.branches[c]
                if child.kind == 'shoot':
                    d = unit(child.points[1] - child.points[0])
                    S.append(end + d * size * .75), R.append(rng.uniform(.018, .035)), G.append(r_end), K.append(1.)
    S, R, G, K = np.array(S), np.array(R), np.array(G), np.array(K)
    helper = make_mesh('Head seeds', S, [], point_attrs={'r': R}, coll=coll)
    g = bpy.data.node_groups.new('Head volume', 'GeometryNodeTree')
    g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N, L = g.nodes.new, g.links.new
    gi, go = N('NodeGroupInput'), N('NodeGroupOutput')
    radius = N('GeometryNodeInputNamedAttribute')
    radius.data_type = 'FLOAT'
    radius.inputs['Name'].default_value = 'r'
    to_points = N('GeometryNodeMeshToPoints')
    L(gi.outputs[0], to_points.inputs['Mesh'])
    L(radius.outputs[0], to_points.inputs['Radius'])
    vol = N('GeometryNodePointsToVolume')
    L(to_points.outputs[0], vol.inputs['Points'])
    vol.inputs['Resolution Mode'].default_value = 'Size'
    vol.inputs['Voxel Size'].default_value = float(np.clip(G.min() * .3, .006, .011))
    radius2 = N('GeometryNodeInputNamedAttribute')
    radius2.data_type = 'FLOAT'
    radius2.inputs['Name'].default_value = 'r'
    L(radius2.outputs[0], vol.inputs['Radius'])
    mesh = N('GeometryNodeVolumeToMesh')
    L(vol.outputs[0], mesh.inputs['Volume'])
    mesh.inputs['Threshold'].default_value = .5
    # Soften the creases between spheres.
    pos = N('GeometryNodeInputPosition')
    blur = N('GeometryNodeBlurAttribute')
    blur.data_type = 'FLOAT_VECTOR'
    L(pos.outputs[0], blur.inputs['Value'])
    blur.inputs['Iterations'].default_value = 8
    smooth = N('GeometryNodeSetPosition')
    L(mesh.outputs[0], smooth.inputs['Geometry'])
    L(blur.outputs[0], smooth.inputs['Position'])
    L(smooth.outputs[0], go.inputs[0])
    mod = helper.modifiers.new('Volume', 'NODES')
    mod.node_group = g
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(helper.evaluated_get(dg))
    bpy.data.objects.remove(helper)
    bpy.data.node_groups.remove(g)
    me.name = 'Pollard head'
    n = len(me.vertices)
    xyz = np.zeros(n * 3, np.float32)
    me.vertices.foreach_get('co', xyz)
    xyz = xyz.reshape(-1, 3).astype(float)
    nrm = np.zeros(n * 3, np.float32)
    me.vertices.foreach_get('normal', nrm)
    nrm = nrm.reshape(-1, 3).astype(float)
    # Each vertex belongs to the sphere whose surface it is nearest: that
    # gives its wood radius (for the bark's scale) and how much knuckle it is.
    owner = np.zeros(n, np.int64)
    s2 = (S ** 2).sum(1)
    for a in range(0, n, 4000):
        x = xyz[a:a + 4000]
        d2 = (x ** 2).sum(1)[:, None] + s2[None] - 2 * x @ S.T
        owner[a:a + 4000] = np.argmin(np.sqrt(np.maximum(d2, 0)) - R[None], 1)
    girth, knob = G[owner], K[owner]
    # Burls: lumpy on the knuckles, gently uneven along the arms.
    seed = int(rng.integers(1 << 20))
    lump = value_noise(xyz * 9., seed, 3) * (.004 + .028 * knob)
    lump += value_noise(xyz * 2.5, seed + 1, 2) * .012
    xyz = xyz + nrm * lump[:, None]
    me.vertices.foreach_set('co', xyz.astype(np.float32).ravel())
    me.attributes.new('barkco', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', xyz.astype(np.float32).ravel())
    me.attributes.new('girth', 'FLOAT', 'POINT').data.foreach_set('value', girth.astype(np.float32))
    rough = np.clip(tree.rough_of(xyz, girth) + .35 * knob, 0, 1)
    me.attributes.new('rough', 'FLOAT', 'POINT').data.foreach_set('value', rough.astype(np.float32))
    me.attributes.new('capr', 'FLOAT', 'POINT').data.foreach_set('value', np.zeros(n, np.float32))
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    me.materials.clear()
    me.materials.append(mat)
    me.polygons.foreach_set('material_index', np.zeros(len(me.polygons), np.int32))
    me.update()
    ob = bpy.data.objects.new('Pollard head', me)
    coll.objects.link(ob)
    tree.notes['head_vertices'] = n
    return ob


# -- leaves and fruit ------------------------------------------------------

def instancer(name, positions, attrs, prototype, coll):
    ob = make_mesh(name, positions, [], point_attrs=attrs, coll=coll)
    g = bpy.data.node_groups.new(name, 'GeometryNodeTree')
    g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N, L = g.nodes.new, g.links.new
    info = N('GeometryNodeObjectInfo')
    info.inputs['Object'].default_value = prototype
    inst = N('GeometryNodeInstanceOnPoints')
    L(N('NodeGroupInput').outputs[0], inst.inputs['Points'])
    L(info.outputs['Geometry'], inst.inputs['Instance'])
    for key, dtype, socket in (('rot', 'FLOAT_VECTOR', 'Rotation'), ('scale', 'FLOAT', 'Scale')):
        a = N('GeometryNodeInputNamedAttribute')
        a.data_type = dtype
        a.inputs['Name'].default_value = key
        L(a.outputs[0], inst.inputs[socket])
    L(inst.outputs[0], N('NodeGroupOutput').inputs[0])
    ob.modifiers.new('Instances', 'NODES').node_group = g
    return ob


def foliage(tree, seed, coll, protos_coll):
    rng = np.random.default_rng(np.random.SeedSequence([seed, 31]))
    protos, image = leaf.atlas(8)
    img = bpy.data.images.new('Plane leaf veins', image.shape[1], image.shape[0], alpha=False, float_buffer=False)
    rgba = np.concatenate([image, np.ones(image.shape[:2] + (1,), np.float32)], 2)
    img.pixels.foreach_set(rgba.ravel())
    img.colorspace_settings.name = 'Non-Color'
    img.pack()
    leaf_mat, pet_mat = materials.leaf(img), materials.petiole()
    objects = []
    for i, (v, f, m, uv) in enumerate(protos):
        objects.append(make_mesh('Leaf %d' % i, v, f, m, (leaf_mat, pet_mat), uv=uv, coll=protos_coll))
    pos, rot, size, vigour = growth.leaf_frames(tree.leaves, seed)
    euler = growth.euler_xyz(rot)
    # Light: how far out on the crown a leaf sits; tint: its own variation.
    if tree.crown is not None:
        light = np.clip(tree.crown.s(pos) * 1.1 - .2, 0, 1) * .7 + .3 * np.clip((pos[:, 2] - tree.crown.base) / (tree.crown.top - tree.crown.base), 0, 1)
    else:
        light = np.clip(.4 + .6 * vigour + rng.normal(0, .15, len(pos)), 0, 1)
    n = len(pos)
    # Leaves on one shoot share a shade (its age and exposure); each leaf
    # varies a little within it.
    _, shoot = np.unique([l[5] for l in tree.leaves], return_inverse=True)
    shoot_tint = rng.beta(1.3, 1.3, shoot.max() + 1)[shoot.ravel()]
    tint = .78 * (.65 * shoot_tint + .35 * rng.beta(1.6, 1.6, n))
    # A few yellowing at the margin, a few with anthracnose.
    u = rng.random(n)
    tint[u < .04] = rng.uniform(.82, .89, int((u < .04).sum()))
    sick = u > .965
    tint[sick] = rng.uniform(.91, 1., int(sick.sum()))
    which = rng.integers(0, len(protos), len(pos))
    for i, proto in enumerate(objects):
        sel = which == i
        if not sel.any():
            continue
        instancer('Leaves %d' % i, pos[sel],
                  {'rot': euler[sel], 'scale': size[sel] * growth.LEAF_SIZE, 'tint': tint[sel], 'light': light[sel]},
                  proto, coll)
    return len(pos)


def fruiting(tree, seed, coll, protos_coll):
    if not tree.fruit:
        return 0
    rng = np.random.default_rng(np.random.SeedSequence([seed, 41]))
    ball, stalk = materials.fruit(), materials.stalk()
    objects = []
    for count in (1, 2, 3):
        v, f, m, grade = leaf.fruit(count, rng)
        objects.append(make_mesh('Fruit %d' % count, v, f, m, (ball, stalk), {'achene': grade}, coll=protos_coll))
    pos = np.array([f[0] for f in tree.fruit])
    counts = np.array([f[1] for f in tree.fruit])
    for k, proto in enumerate(objects):
        sel = counts == k + 1
        if not sel.any():
            continue
        n = int(sel.sum())
        rot = np.c_[rng.normal(0, .15, n), rng.normal(0, .15, n), rng.uniform(0, 2 * pi, n)]
        instancer('Seed balls %d' % (k + 1), pos[sel],
                  {'rot': rot, 'scale': rng.uniform(.9, 1.1, n), 'tint': rng.uniform(0, 1, n)}, proto, coll)
    return len(pos)


def build(tree, seed):
    rng = np.random.default_rng(np.random.SeedSequence([seed, 11]))
    root = collection('London plane')
    protos = collection('Prototypes', root, hidden=True)
    bark, cut = materials.bark(), materials.cut_wood()
    wood_coll = collection('Wood', root)
    bark_rule(tree, rng)
    wood(tree, rng, (bark, cut), wood_coll)
    head(tree, rng, bark, wood_coll)
    leaf_coll = collection('Leaves', root)
    tree.notes['leaf_instances'] = foliage(tree, seed, leaf_coll, protos)
    tree.notes['seed_ball_clusters'] = fruiting(tree, seed, collection('Seed balls', root), protos)
    return tree.notes
