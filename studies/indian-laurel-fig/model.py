"""Assemble one fig in Blender: wood meshes, instanced shoots, the street."""
from math import pi

import bpy
import numpy as np
from mathutils import Matrix, Vector

import form
import leaf
import surface
import wood

UP = np.array([0., 0., 1.])


def mesh(name, verts, faces=None, attrs=None, uv=None, materials=(), mat_index=None, collection=None, smooth=True):
    me = bpy.data.meshes.new(name)
    v = np.asarray(verts, np.float32)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.ravel())
    if faces is not None and len(faces):
        f = np.asarray(faces, np.int32)
        sides = f.shape[1]
        me.loops.add(f.size)
        me.loops.foreach_set('vertex_index', f.ravel())
        me.polygons.add(len(f))
        me.polygons.foreach_set('loop_start', np.arange(0, f.size, sides, dtype=np.int32))
        me.polygons.foreach_set('use_smooth', np.full(len(f), smooth))
        if uv is not None:
            me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32)[f.ravel()].ravel())
        if mat_index is not None:
            me.polygons.foreach_set('material_index', np.asarray(mat_index, np.int32))
    for key, value in (attrs or {}).items():
        value = np.asarray(value)
        if value.dtype.kind == 'i':
            me.attributes.new(key, 'INT', 'POINT').data.foreach_set('value', value.astype(np.int32))
        elif value.ndim == 2:
            me.attributes.new(key, 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', value.astype(np.float32).ravel())
        else:
            me.attributes.new(key, 'FLOAT', 'POINT').data.foreach_set('value', value.astype(np.float32))
    for m in materials:
        me.materials.append(m)
    me.update(calc_edges=True)
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def collection(name, parent=None, hidden=False):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    if hidden:
        c.hide_render = True
        c.hide_viewport = True
    return c


def instancer(name, points, attrs, source, coll):
    """Points that carry one instance each, picked from a collection."""
    ob = mesh(name, points, attrs=attrs, collection=coll)
    g = bpy.data.node_groups.new(name + ' instances', 'GeometryNodeTree')
    g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    nodes, links = g.nodes, g.links
    gin, gout = nodes.new('NodeGroupInput'), nodes.new('NodeGroupOutput')
    info = nodes.new('GeometryNodeCollectionInfo')
    info.inputs['Collection'].default_value = source
    info.inputs['Separate Children'].default_value = True
    info.inputs['Reset Children'].default_value = True
    inst = nodes.new('GeometryNodeInstanceOnPoints')
    inst.inputs['Pick Instance'].default_value = True
    links.new(gin.outputs[0], inst.inputs['Points'])
    links.new(info.outputs[0], inst.inputs['Instance'])
    for field, dtype, socket in (('proto', 'INT', 'Instance Index'), ('rot', 'FLOAT_VECTOR', 'Rotation'), ('scale', 'FLOAT', 'Scale')):
        a = nodes.new('GeometryNodeInputNamedAttribute')
        a.data_type = dtype
        a.inputs['Name'].default_value = field
        links.new(a.outputs[0], inst.inputs[socket])
    links.new(inst.outputs[0], gout.inputs[0])
    ob.modifiers.new('Instances', 'NODES').node_group = g
    return ob


def orient(dirs, rng):
    """Euler angles that turn +Z onto each direction with a random roll."""
    out = np.zeros((len(dirs), 3))
    for i, d in enumerate(dirs):
        q = Vector(d).to_track_quat('Z', 'Y')
        m = q.to_matrix() @ Matrix.Rotation(rng.uniform(0, 2 * pi), 3, 'Z')
        out[i] = m.to_euler()
    return out


def prototypes(materials, coll, maker, count, prefix):
    for i in range(count):
        a = maker(i)
        mesh(f'{prefix} {i:02d}', a['v'], a['f'], attrs=dict(age=a['age'], rand=a['rand']), uv=a['uv'],
             materials=materials, mat_index=a['mat'], collection=coll)


def street(rng, mats, coll):
    """A San Francisco sidewalk with a tree basin; the street lies toward -Y."""
    curb, back, half = form.CURB_Y, 4.2, 24.
    bx, by0, by1 = form.BASIN
    # Sidewalk with the basin cut out, as four rectangles.
    rects = [((-half, curb), (-bx, back)), ((bx, curb), (half, back)),
             ((-bx, curb), (bx, by0)), ((-bx, by1), (bx, back))]
    v, f = [], []
    for (x0, y0), (x1, y1) in rects:
        k = len(v)
        v += [(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)]
        f.append((k, k + 1, k + 2, k + 3))
    # Curb face and basin walls.
    k = len(v)
    v += [(-half, curb, 0), (half, curb, 0), (half, curb, -form.ROAD_DROP), (-half, curb, -form.ROAD_DROP)]
    f.append((k + 3, k + 2, k + 1, k))
    for (x0, y0), (x1, y1) in [((-bx, by0), (bx, by0)), ((bx, by0), (bx, by1)), ((bx, by1), (-bx, by1)), ((-bx, by1), (-bx, by0))]:
        k = len(v)
        v += [(x0, y0, 0), (x1, y1, 0), (x1, y1, -.08), (x0, y0, -.08)]
        f.append((k, k + 1, k + 2, k + 3))
    mesh('Sidewalk', v, f, materials=[mats['concrete']], collection=coll, smooth=False)
    road = -form.ROAD_DROP
    mesh('Roadway', [(-half, curb, road), (half, curb, road), (half, -30, road), (-half, -30, road)], [(0, 3, 2, 1)],
         materials=[mats['asphalt']], collection=coll, smooth=False)
    mesh('Plaza', [(-half, back, 0), (half, back, 0), (half, 30, 0), (-half, 30, 0)], [(0, 1, 2, 3)],
         materials=[mats['concrete']], collection=coll, smooth=False)
    # Basin soil: a gently mounded grid.
    n = 40
    xs = np.linspace(-bx, bx, n)
    ys = np.linspace(by0, by1, n)
    X, Y = np.meshgrid(xs, ys, indexing='ij')
    Z = -.055 + .02 * np.sin(X * 17 + 1) * np.cos(Y * 13) + .012 * rng.normal(size=X.shape)
    vv = np.stack([X, Y, Z], -1).reshape(-1, 3)
    i = np.arange(n - 1)[:, None] * n + np.arange(n - 1)[None, :]
    ff = np.stack([i, i + n, i + n + 1, i + 1], -1).reshape(-1, 4)
    mesh('Basin', vv, ff, materials=[mats['soil']], collection=coll)


def figure(mat, coll, at):
    """A neutral 1.75 m standing figure for scale."""
    parts = []
    def capsule(a, b, r):
        a, b = np.array(a, float), np.array(b, float)
        d = b - a
        L = np.linalg.norm(d)
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=r, depth=L, location=tuple((a + b) / 2))
        o = bpy.context.object
        o.rotation_euler = Vector(d).to_track_quat('Z', 'Y').to_euler()
        parts.append(o)
        for p in (a, b):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=r, location=tuple(p))
            parts.append(bpy.context.object)
    for s in (-1, 1):
        capsule((.1 * s, 0, .06), (.1 * s, 0, .47), .062)       # shin
        capsule((.1 * s, 0, .47), (.1 * s, 0, .86), .078)       # thigh
        capsule((.21 * s, 0, 1.40), (.25 * s, .02, 1.13), .045)  # upper arm
        capsule((.25 * s, .02, 1.13), (.26 * s, .03, .87), .038)  # forearm
    capsule((0, 0, .9), (0, 0, 1.38), .15)                      # torso
    capsule((-.14, 0, 1.40), (.14, 0, 1.40), .06)               # shoulders
    capsule((0, 0, 1.44), (0, 0, 1.52), .05)                    # neck
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=.11, location=(0, 0, 1.64))
    head = bpy.context.object
    head.scale = (.88, .95, 1.)
    parts.append(head)
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = head
    bpy.ops.object.join()
    o = bpy.context.object
    o.name = 'Figure 1.75 m'
    o.data.materials.clear()
    o.data.materials.append(mat)
    for c in o.users_collection:
        c.objects.unlink(o)
    coll.objects.link(o)
    o.data.transform(o.matrix_world)
    o.matrix_world.identity()
    o.location = at
    return o


def stakes(tree, wood_mat, tie_mat, coll):
    """Nursery stakes either side of a young tree, tied to the trunk."""
    parts = []
    for side in (-1, 1):
        x = .36 * side
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=.024, depth=2.5, location=(x, .02, 1.17))
        parts.append((bpy.context.object, wood_mat))
        for h in (1.25, 1.75):
            c = np.array([float(np.interp(h, tree.axis[:, 2], tree.axis[:, i])) for i in range(2)])
            # The trunk at this height: its fused stems reach past the core.
            r = tree.stats['dbh_in'] * .0254 / 2 * .8
            a, b = np.array([x, .02, h]), np.array([c[0] + r * side, c[1], h])
            d = b - a
            bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=.008, depth=float(np.linalg.norm(d)),
                                                location=tuple((a + b) / 2))
            o = bpy.context.object
            o.rotation_euler = Vector(d).to_track_quat('Z', 'Y').to_euler()
            o.scale = (1., 2.2, 1.)
            parts.append((o, tie_mat))
    for o, m in parts:
        o.data.materials.append(m)
        for c in o.users_collection:
            c.objects.unlink(o)
        coll.objects.link(o)
        o.name = 'Nursery stake' if m is wood_mat else 'Stake tie'


def make(seed, figure_at=None):
    tree = form.grow(seed)
    rng = np.random.default_rng(seed * 31 + 5)
    mats = dict(bark=surface.bark(), leaf=surface.leaf(), stem=surface.stem(), fig=surface.fig(),
                sheath=surface.sheath(), litter=surface.litter(), concrete=surface.concrete(),
                asphalt=surface.asphalt(), soil=surface.soil(), clay=surface.clay(),
                stake=surface.stake(), tie=surface.tie())
    c_wood = collection('Wood')
    c_crown = collection('Crown')
    c_ground = collection('Street')
    c_proto = collection('Shoot prototypes', hidden=True)
    c_litter = collection('Litter prototypes', hidden=True)

    w = wood.build(tree)
    v, f, att = w['field']
    mesh('Trunk and limbs', v, f, attrs=att, materials=[mats['bark']], collection=c_wood)
    v, f, att = w['tubes']
    mesh('Twigs', v, f, attrs=att, materials=[mats['bark']], collection=c_wood)

    leaf_mats = [mats['leaf'], mats['stem'], mats['fig'], mats['sheath']]
    prototypes(leaf_mats, c_proto, leaf.shoot, leaf.PROTOTYPES, 'Shoot')
    prototypes([mats['litter']], c_litter, leaf.litter, 6, 'Fallen leaf')

    s = tree.sites
    n = len(s['pos'])
    dirs = form.unit(s['normal'] * .75 + UP * .25 + rng.normal(0, .3, (n, 3)))
    tone = s['tone']
    instancer('Shoots', s['pos'], dict(proto=rng.integers(0, leaf.PROTOTYPES, n), rot=orient(dirs, rng),
                                       scale=s['scale'], flush=s['flush'], tone=tone),
              c_proto, c_crown)
    inner = tree.inner
    if len(inner['pos']):
        # Leafy shoots along the thin wood inside the crown, smaller and shaded.
        m = len(inner['pos'])
        instancer('Inner shoots', inner['pos'],
                  dict(proto=rng.integers(0, leaf.PROTOTYPES, m),
                       rot=orient(form.unit(inner['normal'] + rng.normal(0, .25, (m, 3))), rng),
                       scale=rng.uniform(.5, .8, m), flush=rng.uniform(0, .3, m), tone=rng.random(m)),
                  c_proto, c_crown)
    sp = tree.sprouts
    if len(sp['pos']):
        m = len(sp['pos'])
        instancer('Sprouts', sp['pos'], dict(proto=rng.integers(0, leaf.PROTOTYPES, m),
                                             rot=orient(form.unit(sp['normal'] + rng.normal(0, .2, (m, 3))), rng),
                                             scale=rng.uniform(.5, .85, m), flush=np.ones(m), tone=rng.random(m)),
                  c_proto, c_crown)

    street(rng, mats, c_ground)
    # Fallen leaves in the basin and scattered under the crown.
    k = 900
    pts = np.c_[rng.uniform(-.53, .53, k), rng.uniform(-.48, .53, k), np.full(k, -.035)]
    far = rng.normal(0, 1, (int(tree.stats['crown_width_m'] * 60), 2)) * tree.stats['crown_width_m'] * .3
    far = far[(far[:, 1] > -.78) & (far[:, 1] < 4.1) & ~((np.abs(far[:, 0]) < .56) & (far[:, 1] > -.51) & (far[:, 1] < .56))]
    pts = np.vstack([pts, np.c_[far, np.full(len(far), .003)]])
    m = len(pts)
    flat = form.unit(np.c_[rng.normal(0, .25, (m, 2)), np.ones(m)])
    instancer('Litter', pts, dict(proto=rng.integers(0, 6, m), rot=orient(flat, rng),
                                  scale=rng.uniform(.8, 1.15, m), rand=rng.random(m)),
              c_litter, c_ground)
    if tree.stats['habit'] == 'young':
        stakes(tree, mats['stake'], mats['tie'], c_ground)
    if figure_at is not None:
        figure(mats['clay'], c_ground, figure_at)
    return tree
