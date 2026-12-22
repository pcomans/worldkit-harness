"""Build one magnolia as an editable Blender scene."""
from math import pi

import bpy
import numpy as np

import flowers
import growth
import leaves
import surface
import wood

PROTOTYPES = 12


def mesh(name, verts, faces=[], uv=None, attrs=None, mat=None, link=True, smooth=True):
    me = bpy.data.meshes.new(name)
    v = np.asarray(verts, np.float32).reshape(-1, 3)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.ravel())
    if isinstance(faces, tuple):
        loops, sizes = faces                # mixed polygons, flat
    else:
        f = np.asarray(faces, np.int32).reshape(len(faces), -1) if len(faces) else np.zeros((0, 4), np.int32)
        loops, sizes = f.ravel(), np.full(len(f), f.shape[1])
    if len(sizes):
        loops = np.asarray(loops, np.int32)
        me.loops.add(len(loops))
        me.loops.foreach_set('vertex_index', loops)
        me.polygons.add(len(sizes))
        me.polygons.foreach_set('loop_start', np.r_[0, np.cumsum(sizes)[:-1]].astype(np.int32))
        me.polygons.foreach_set('use_smooth', np.full(len(sizes), smooth))
    if uv is not None:
        me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    for key, (domain, kind, values) in (attrs or {}).items():
        a = me.attributes.new(key, kind, domain)
        field = {'FLOAT': 'value', 'INT': 'value', 'FLOAT_VECTOR': 'vector'}[kind]
        a.data.foreach_set(field, np.asarray(values, np.int32 if kind == 'INT' else np.float32).ravel())
    me.update(calc_edges=True)
    me.validate(verbose=False)
    if mat is not None:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    if link:
        bpy.context.scene.collection.objects.link(ob)
    return ob


def collection(name, parent=None, exclude=False):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    if exclude:
        bpy.context.view_layer.layer_collection.children[name].exclude = True
    return c


def move(ob, col):
    for c in ob.users_collection:
        c.objects.unlink(ob)
    col.objects.link(ob)


def leaf_prototypes(mat):
    col = collection('Leaf prototypes', exclude=True)
    rng = np.random.default_rng(np.random.SeedSequence([7041, 3]))
    for i in range(PROTOTYPES):
        v, f, uv, part = leaves.leaf(rng)
        uvl = uv[f.ravel()]
        ob = mesh(f'Leaf {i:02d}', v, f, uvl, {'part': ('POINT', 'FLOAT', part)}, mat, link=False)
        col.objects.link(ob)
    return col


def flower_prototypes(mat):
    col = collection('Flower prototypes', exclude=True)
    for i, (label, (v, f, uv, part)) in enumerate(flowers.prototypes()):
        ob = mesh(f'{label} {i:02d}', v, f, uv[f.ravel()], {'part': ('POINT', 'FLOAT', part)}, mat, link=False)
        # Tepals are thick and fleshy, a few millimetres.
        thick = ob.modifiers.new('Thickness', 'SOLIDIFY')
        thick.thickness, thick.offset = .006, 0.
        col.objects.link(ob)
    return col


def instancer(name, data, protos, mat):
    """Points carrying rotation, scale and colour attributes, instanced
    with leaf prototypes by geometry nodes. Kept as instances: realised,
    a big tree is millions of faces."""
    ob = mesh(name, data['pos'], attrs={
        'rot': ('POINT', 'FLOAT_VECTOR', data['rot']),
        'size': ('POINT', 'FLOAT', data['scale']),
        'proto': ('POINT', 'INT', data['proto']),
        'age': ('POINT', 'FLOAT', data['age']),
        'tone': ('POINT', 'FLOAT', data['tone']),
    })
    group = protos.name + ' instancing'
    g = bpy.data.node_groups.get(group)
    if g is None:
        g = bpy.data.node_groups.new(group, 'GeometryNodeTree')
        g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
        g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
        n, link = g.nodes.new, g.links.new
        src = n('GeometryNodeCollectionInfo')
        src.inputs['Collection'].default_value = protos
        src.inputs['Separate Children'].default_value = True
        src.inputs['Reset Children'].default_value = True
        ins = n('GeometryNodeInstanceOnPoints')
        ins.inputs['Pick Instance'].default_value = True
        link(n('NodeGroupInput').outputs[0], ins.inputs['Points'])
        link(src.outputs[0], ins.inputs['Instance'])
        for field, kind, socket in (('rot', 'FLOAT_VECTOR', 'Rotation'), ('size', 'FLOAT', 'Scale'),
                                    ('proto', 'INT', 'Instance Index')):
            at = n('GeometryNodeInputNamedAttribute')
            at.data_type = kind
            at.inputs['Name'].default_value = field
            link(at.outputs[0], ins.inputs[socket])
        link(ins.outputs[0], n('NodeGroupOutput').inputs[0])
    ob.modifiers.new('Leaves', 'NODES').node_group = g
    ob.data.materials.append(mat)
    return ob


def sidewalk(mat):
    big = 80.
    # Sidewalk at 0, kerb face at y = -0.7, street 15 cm lower.
    v = [(-big, -.7, 0), (big, -.7, 0), (big, big, 0), (-big, big, 0),
         (-big, -.7, -.15), (big, -.7, -.15), (-big, -big, -.15), (big, -big, -.15)]
    f = [(0, 1, 2, 3), (4, 5, 1, 0), (6, 7, 5, 4)]
    ob = mesh('Sidewalk', v, f, mat=mat, smooth=False)
    return ob


def fallen(tree, rng, protos_n):
    """Dry leaves on the sidewalk and in the well, thickest under the crown."""
    p = tree['params']
    n = int(15 + 8*p['width'])
    r = .5*p['width']*np.sqrt(rng.random(n))*1.1
    a = rng.uniform(0, 2*pi, n)
    pos = np.stack([r*np.cos(a), r*np.sin(a), np.full(n, .006)], -1)
    pos[:, 1] = np.maximum(pos[:, 1], -.66)
    yaw = rng.uniform(0, 2*pi, n)
    flip = rng.random(n) < .4
    rot = np.stack([np.where(flip, pi, 0) + rng.normal(0, .08, n), rng.normal(0, .08, n), yaw], -1)
    return dict(pos=pos, rot=rot, scale=rng.uniform(.13, .2, n), age=np.full(n, 2.), tone=rng.random(n),
                proto=rng.integers(0, protos_n, n))


def cylinder(a, b, r, n=12):
    """A closed cylinder from a to b: vertices and faces."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = (b - a) / np.linalg.norm(b - a)
    x = np.cross(d, [0, 0, 1.] if abs(d[2]) < .9 else [1., 0, 0])
    x /= np.linalg.norm(x)
    y = np.cross(d, x)
    ang = np.linspace(0, 2*pi, n, endpoint=False)
    ring = r*(np.cos(ang)[:, None]*x + np.sin(ang)[:, None]*y)
    v = np.r_[a + ring, b + ring]
    side = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    polys = side + [tuple(range(n - 1, -1, -1)), tuple(range(n, 2*n))]
    return v, (np.concatenate(polys), np.array([len(q) for q in polys]))


STAKED_BELOW_CM = 11.


def stakes(tree, wood_mat, tie_mat, rng):
    """A young street tree stands between two lodgepole stakes along the
    kerb, tied to them with rubber straps; older trees have lost theirs."""
    p = tree['params']
    r = p['dbh_cm']/200
    pos = tree['pos'][tree['kind'] == 0]
    ax = lambda z: pos[np.argmin(np.abs(pos[:, 2] - z))]
    obs = []
    for s in (-1, 1):
        x = s*rng.uniform(.28, .36)
        top = rng.uniform(2.1, 2.5)
        lean = rng.normal(0, .02, 2)
        v, f = cylinder((x, 0, -.1), (x + lean[0], lean[1], top), .032)
        obs.append(mesh('Stake', v, f, mat=wood_mat, smooth=False))
        for z in (rng.uniform(1.1, 1.3), rng.uniform(1.6, 1.85)):
            # A slack rubber strap: from the stake to the trunk it sags.
            a = np.array((x + lean[0]*z/top, lean[1]*z/top, z))
            b = ax(z) + (s*r*.9, 0, 0)
            t = np.linspace(0, 1, 9)[:, None]
            c = a + (b - a)*t - np.array([0, 0, 1.])*rng.uniform(.03, .07)*4*t*(1 - t)
            tb = wood.Builder()
            tb.tube(c, np.full(len(c), .006), 8, 0.)
            v, f, _, _, _ = tb.arrays()
            obs.append(mesh('Tie', v, f, mat=tie_mat))
    return obs


def figure(mat):
    """A plain 1.75 m figure for scale, built from rounded primitives."""
    parts = []

    def blob(center, size, seg=16):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg//2, location=center)
        o = bpy.context.object
        o.scale = size
        parts.append(o)

    def limb(a, b, r):
        a, b = np.array(a), np.array(b)
        d = b - a
        L = np.linalg.norm(d)
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=r, depth=L, location=(a + b)/2)
        o = bpy.context.object
        o.rotation_mode = 'QUATERNION'
        from mathutils import Vector
        o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(Vector(d/L))
        parts.append(o)
        blob(a, (r, r, r))
        blob(b, (r, r, r))

    blob((0, 0, 1.635), (.095, .105, .115))                    # head
    limb((0, 0, 1.47), (0, 0, 1.53), .05)                      # neck
    blob((0, 0, 1.25), (.19, .12, .24))                        # chest
    blob((0, 0, 1.0), (.17, .11, .16))                         # hips
    for s in (-1, 1):
        limb((.1*s, 0, .93), (.11*s, .01, .5), .065)          # thighs
        limb((.11*s, .01, .5), (.11*s, .02, .08), .05)        # shins
        blob((.11*s, -.05, .04), (.05, .12, .04))             # feet
        limb((.2*s, 0, 1.42), (.25*s, .03, 1.12), .045)       # upper arms
        limb((.25*s, .03, 1.12), (.27*s, -.02, .84), .038)    # forearms
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.data.transform(ob.matrix_world)
    ob.matrix_world.identity()
    ob.name = 'Scale figure 1.75 m'
    ob.data.materials.append(mat)
    bpy.ops.object.shade_smooth()
    return ob


def make(seed, dbh_cm=None, bloom=.03):
    tree = growth.grow(seed, dbh_cm)
    p = tree['params']
    rng = np.random.default_rng(np.random.SeedSequence([seed, 3]))
    bark, leaf, ground = surface.bark(), surface.leaf(), surface.ground()
    protos = leaf_prototypes(leaf)
    placed, shoots = leaves.place(tree, rng, PROTOTYPES)
    chains = growth.chains(tree)
    v, f, uv, r, cut = wood.mesh(tree, chains, shoots, rng)
    wood_col = collection('Wood')
    ob = mesh('Trunk and branches', v, f, uv, {'girth': ('POINT', 'FLOAT', r), 'cut': ('POINT', 'FLOAT', cut)}, bark)
    ob['bark_age'] = p['bark_age']        # read by the bark material
    move(ob, wood_col)
    leaf_col = collection('Leaves')
    move(instancer('Leaves', placed, protos, leaf), leaf_col)
    blooms = flowers.place(tree, (tree['pos'][tree['tips']], shoots[1], shoots[2]), rng, bloom)
    if len(blooms['pos']):
        fm = surface.flower()
        move(instancer('Flowers', blooms, flower_prototypes(fm), fm), leaf_col)
    ground_col = collection('Ground')
    move(sidewalk(ground), ground_col)
    if p['dbh_cm'] < STAKED_BELOW_CM:
        for o in stakes(tree, surface.stake(), surface.tie(), rng):
            move(o, ground_col)
    move(instancer('Fallen leaves', fallen(tree, rng, PROTOTYPES), protos, leaf), ground_col)
    fig_col = collection('Scale figure')
    fig = figure(surface.figure())
    move(fig, fig_col)
    pos = tree['pos']
    stats = dict(
        seed=seed, form=p['form'], cultivar=p['cultivar'], dbh_cm=p['dbh_cm'],
        height_m=round(float(np.max(placed['pos'][:, 2])), 2),
        crown_width_m=round(float(np.ptp(placed['pos'][:, 0]) + np.ptp(placed['pos'][:, 1]))/2, 2),
        clear_trunk_m=round(p['clear'], 2),
        fork_m=round(p['fork'], 2) if p['fork'] else None,
        limbs=p['limbs'] if p['form'] == 'decurrent' else 0,
        side_pruned=p['cut'], season=p['season'], staked=p['dbh_cm'] < STAKED_BELOW_CM,
        crown_base_m=round(float(np.min(placed['pos'][:, 2])), 2),
        nodes=len(pos), shoots=len(tree['tips']), leaves=len(placed['pos']), flowers=len(blooms['pos']),
        wood_faces=len(f[1]), pipe_exponent=p['pipe_exponent'],
    )
    return tree, placed, stats, fig
