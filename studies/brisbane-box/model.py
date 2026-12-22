"""Turn a grown specimen into an editable Blender scene."""
from math import atan2, pi

import bpy
import numpy as np

import growth
import shoot
import surface
from tube import Builder, spline, tube, unit

UP = np.array([0., 0., 1.])


def mesh(name, verts, polys, mats=None, materials=(), attrs=None, collection=None):
    """Build a mesh from mixed polygons and per-vertex attributes.

    attrs: name -> array (V,) float, (V,3) vector, or 'uv_v' -> (V,2) UV."""
    me = bpy.data.meshes.new(name)
    V = np.asarray(verts, np.float32).reshape(-1, 3)
    me.vertices.add(len(V))
    me.vertices.foreach_set('co', V.ravel())
    if polys:
        loops = np.concatenate([p.ravel() for p in polys]).astype(np.int32)
        sizes = np.concatenate([np.full(len(p), p.shape[1]) for p in polys]).astype(np.int32)
        starts = np.r_[0, np.cumsum(sizes)[:-1]].astype(np.int32)
        me.loops.add(len(loops))
        me.loops.foreach_set('vertex_index', loops)
        me.polygons.add(len(sizes))
        me.polygons.foreach_set('loop_start', starts)
        me.polygons.foreach_set('use_smooth', np.ones(len(sizes), bool))
        if mats is not None:
            me.polygons.foreach_set('material_index', np.concatenate(mats).astype(np.int32))
    for k, a in (attrs or {}).items():
        a = np.asarray(a, np.float32)
        if k == 'uv_v':
            if polys:
                layer = me.uv_layers.new(name='UVMap')
                layer.data.foreach_set('uv', a[loops].ravel())
        elif a.ndim == 1:
            me.attributes.new(k, 'FLOAT', 'POINT').data.foreach_set('value', a)
        else:
            me.attributes.new(k, 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', a.ravel())
    me.update(calc_edges=True)
    for m in materials:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def collection(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    return c


def from_builder(name, b, materials, coll):
    V, polys, mats, attrs = b.arrays()
    return mesh(name, V, polys, mats, materials, attrs, coll)


def ring_spacing(r):
    return float(np.interp(r, [.006, .03, .08, .2], [.07, .035, .016, .011]))


def sides_for(r):
    return int(np.clip(round(2 * pi * r / .007), 5, 200))


def wood(g, rng, coll, bark):
    """Trunk, limbs and branches as swept tubes with seamless bark coordinates."""
    P, r, par = g['P'], g['r'], g['parent']
    spec = g['spec']
    b = Builder()
    for k, path in enumerate(g['paths']):
        ids = list(path)
        pts = P[ids]
        attached = par[ids[-1]] >= 0 and len(ids) > 1 and par[ids[1]] == ids[0]
        root = k == 0
        if len(ids) < 2:
            continue
        rad = growth.tube_radii(g, ids)
        c, rr = spline(pts, rad, ring_spacing)
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
        if attached:
            # A swelling collar where the branch leaves its parent.
            rp = r[ids[0]]
            rr = rr * (1 + .32 * np.exp(-np.maximum(0, arc - rp * .9) / (1.6 * rr[0] + 1e-4)))
        n = sides_for(rr.max())
        z = c[:, 2]
        phase = rng.uniform(0, 2 * pi)
        if root:
            # Root flare: buttress lobes that fade a metre up the trunk; a
            # nursery stem goes almost straight into the soil.
            lob = rng.uniform(0, 2 * pi, 3)
            flare = .15 if spec['young'] else .55

            def shape(a, s, z=z, flare=flare):
                A = (flare * np.exp(-np.maximum(z, -.05)[:, None] / .22) + .04 * np.exp(-np.maximum(z, 0)[:, None] / 1.2))
                lobes = .5 + .3 * np.cos(5 * a + lob[0]) + .2 * np.cos(3 * a + lob[1]) + .15 * np.cos(8 * a + lob[2])
                wob = .035 * np.sin(2 * a + z[:, None] * 1.7) + .02 * np.sin(5 * a - z[:, None] * 2.3)
                return 1 + A * lobes[None, :] + wob
        else:
            def shape(a, s, phase=phase):
                return 1 + .03 * np.sin(3 * a[None, :] + s[:, None] * 3 + phase)
        t = tube(c, rr, n, shape=shape, cap=not root and rr[-1] < .02, phase=phase)
        off = rng.uniform(0, 50)
        Rv = t['radius']
        co = np.c_[Rv * np.cos(t['angle']), Rv * np.sin(t['angle']), t['arc'] + off]
        girth = np.repeat(rr, n)
        if len(girth) < len(t['verts']):
            girth = np.r_[girth, rr[-1]]
        if root:
            stem = (b.count, b.count + len(t['verts']))
        b.add(t['verts'], [t['quads'], t['tris']], 0, barkco=co, girth=girth, height=t['verts'][:, 2])

    # Healed clearance cuts on the clear trunk: a ring of woundwood that
    # has rolled over the cut face, standing barely proud of the bark.
    trunk = g['paths'][0]
    for p, d, frac in g['cuts']:
        i = min(trunk, key=lambda j: abs(P[j][2] - p[2]))
        rt = r[i]
        rs = max(.015, rt * frac * .45)
        d = unit(d - UP * (d @ UP) * .8)
        lift = growth.bark_lift(rt, g['spec']['rough'])
        s_ = np.r_[rt * .8, rt + lift + np.array([-.002, .006, .011, .013, .0135])]
        c = P[i] + d[None, :] * s_[:, None]
        rr = rs * np.array([1.25, 1.22, 1.12, .82, .45, .08])
        t = tube(c, rr, sides_for(rs), cap=True)
        co = np.c_[t['radius'] * np.cos(t['angle']), t['radius'] * np.sin(t['angle']), t['arc'] + rng.uniform(0, 50)]
        b.add(t['verts'], [t['quads'], t['tris']], 0, barkco=co, girth=np.full(len(t['verts']), .006),
              height=t['verts'][:, 2])

    # A few surface roots spreading into the basin soil, in proportion to
    # the trunk; a young tree has none showing.
    i0 = trunk[1]
    r0 = r[i0]
    for k in range(0 if spec['young'] else int(rng.integers(3, 6))):
        az = rng.uniform(0, 2 * pi)
        dirn = np.array([np.cos(az), np.sin(az), 0])
        L = r0 * rng.uniform(2.5, 4.)
        pts = np.array([[0, 0, .12], *(dirn * L * s + UP * (.05 - .12 * s) for s in (.35, .7, 1.))])
        rad = r0 * np.array([.55, .38, .22, .1])
        c, rr = spline(pts, rad, .02)
        t = tube(c, rr, sides_for(rr[0]), cap=True)
        co = np.c_[t['radius'] * np.cos(t['angle']), t['radius'] * np.sin(t['angle']), t['arc'] + rng.uniform(0, 50)]
        b.add(t['verts'], [t['quads'], t['tris']], 0, barkco=co,
              girth=np.full(len(t['verts']), r0 * .6), height=t['verts'][:, 2])
    ob = from_builder('Wood', b, [bark], coll)
    # The trunk's own vertices, for a tape that does not catch a branch.
    ob['stem_verts'] = stem
    return ob


def stakes(g, rng, coll):
    """A young tree's two lodgepole stakes, set either side of the trunk
    along the curb, each with a rubber figure-eight tie to the stem."""
    P, r = g['P'], g['r']
    trunk = g['paths'][0]
    b = Builder()
    ties = Builder()
    for s in (-1, 1):
        x = s * rng.uniform(.26, .32)
        y = rng.normal(0, .03)
        top = rng.uniform(2.2, 2.5)
        c = np.array([[x, y, -.5], [x + rng.normal(0, .01), y + rng.normal(0, .01), top]])
        t = tube(c, np.array([.028, .025]), 14, cap=True)
        b.add(t['verts'], [t['quads'], t['tris']], 0)
        for z in (rng.uniform(1.15, 1.3),):
            i = min(trunk, key=lambda j: abs(P[j][2] - z))
            q = P[i]
            rt = r[i] + .004
            # Loop round the stem, cross, loop round the stake.
            a = np.linspace(0, 2 * pi, 25)
            ring = np.c_[q[0] + rt * np.cos(a), q[1] + rt * np.sin(a), np.full(25, z)]
            st = np.c_[x + .031 * np.cos(a), y + .031 * np.sin(a), np.full(25, z)]
            for pts in (ring, st, np.array([[q[0] + s * rt, q[1] + .004, z], [x - s * .031, y + .004, z]]),
                        np.array([[q[0] + s * rt, q[1] - .004, z], [x - s * .031, y - .004, z]])):
                t = tube(pts, np.full(len(pts), .004), 6)
                ties.add(t['verts'], [t['quads']], 0)
    ob = from_builder('Stakes', b, [surface.stake()], coll)
    from_builder('Tree ties', ties, [surface.rubber()], coll)
    return ob


def instancer(name, points, attrs, source, coll):
    """Points that carry instances of `source`'s objects by index."""
    ob = mesh(name, points, [], attrs=None, collection=coll)
    me = ob.data
    me.attributes.new('proto', 'INT', 'POINT').data.foreach_set('value', np.asarray(attrs['proto'], np.int32))
    me.attributes.new('rot', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', np.asarray(attrs['rot'], np.float32).ravel())
    me.attributes.new('scale', 'FLOAT', 'POINT').data.foreach_set('value', np.asarray(attrs['scale'], np.float32))
    gr = bpy.data.node_groups.new(name, 'GeometryNodeTree')
    gr.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    gr.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N, L = gr.nodes.new, gr.links.new
    gi, go = N('NodeGroupInput'), N('NodeGroupOutput')
    ci = N('GeometryNodeCollectionInfo')
    ci.inputs['Collection'].default_value = source
    ci.inputs['Separate Children'].default_value = True
    ci.inputs['Reset Children'].default_value = True
    ins = N('GeometryNodeInstanceOnPoints')
    L(gi.outputs[0], ins.inputs['Points'])
    L(ci.outputs[0], ins.inputs['Instance'])
    ins.inputs['Pick Instance'].default_value = True
    for field, dtype, sock in (('proto', 'INT', 'Instance Index'), ('rot', 'FLOAT_VECTOR', 'Rotation'),
                               ('scale', 'FLOAT', 'Scale')):
        a = N('GeometryNodeInputNamedAttribute')
        a.data_type = dtype
        a.inputs['Name'].default_value = field
        L(a.outputs[0], ins.inputs[sock])
    L(ins.outputs[0], go.inputs[0])
    ob.modifiers.new('Instances', 'NODES').node_group = gr
    return ob


def foliage(g, rng, coll, mats):
    """Shoot prototypes (fixed for the species) instanced on the sites growth.py chose."""
    protos = bpy.data.collections.new('Shoot prototypes')
    for i, (key, b) in enumerate(shoot.prototypes()):
        from_builder('Shoot %02d' % i, b, mats, protos)
    S = g['sites']
    return instancer('Shoot sites', S['pos'], dict(proto=S['proto'], rot=S['rot'], scale=S['scale']), protos, coll), protos


def make(seed, dbh_in=None):
    g = growth.grow(seed, dbh_in)
    rng = np.random.default_rng([seed, 3])
    tree = collection('Brisbane box')
    offset = rng.uniform(0, 100)
    bark = surface.bark(g['spec']['rough'], offset, g['spec']['young'])
    mats = [surface.twig(), surface.foliage(), surface.capsule()]
    ob = wood(g, rng, tree, bark)
    ob.modifiers.new('Bark relief', 'NODES').node_group = surface.displacement(g['spec']['rough'], offset)
    sites, protos = foliage(g, rng, tree, mats)
    if g['spec']['young']:
        stakes(g, rng, tree)
    return g, mats, protos
