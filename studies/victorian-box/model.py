"""Builds one Victorian box in the open Blender scene from its skeleton.

Wood thicker than a few voxels is fused into one surface: spheres along the
skeleton become a signed distance field, concave forks are filleted, and the
field is meshed. Smooth grey bark shows every seam, so forks must grow out
of each other rather than intersect. Thinner shoots are tubes rooted inside
their parent. Leaf rosettes are instances of the species' shared
prototypes, placed on shoot tips by a geometry-nodes modifier.
"""
from math import pi
import bpy
import numpy as np
from mathutils import Matrix, Vector, kdtree

import foliage
import growth
import surface

UP = np.array([0., 0., 1.])
MATERIALS = {}


def materials():
    if not MATERIALS:
        MATERIALS.update(bark=surface.bark(), leaf=surface.foliage(), concrete=surface.concrete(),
                         asphalt=surface.asphalt(), facade=surface.facade(), soil=surface.soil(), verge=surface.verge(), figure=surface.figure())
    return MATERIALS


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def collection(name, parent=None):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        (parent or bpy.context.scene.collection).children.link(c)
    return c


def mesh_object(name, verts, faces, coll, mat=None, uv=None, attrs=None, smooth=True):
    me = bpy.data.meshes.new(name)
    verts = np.asarray(verts, np.float32).reshape(-1, 3)
    faces = np.asarray(faces, np.int32)
    me.vertices.add(len(verts))
    me.vertices.foreach_set('co', verts.ravel())
    if len(faces):
        k = faces.shape[1]
        me.loops.add(faces.size)
        me.loops.foreach_set('vertex_index', faces.ravel())
        me.polygons.add(len(faces))
        me.polygons.foreach_set('loop_start', np.arange(0, faces.size, k, dtype=np.int32))
        me.polygons.foreach_set('use_smooth', np.full(len(faces), smooth))
    if uv is not None:
        layer = me.uv_layers.new(name='UVMap')
        layer.data.foreach_set('uv', np.asarray(uv, np.float32)[faces.ravel()].ravel())
    for key, val in (attrs or {}).items():
        val = np.asarray(val, np.float32)
        if val.ndim == 2:
            me.attributes.new(key, 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', val.ravel())
        elif val.dtype.kind == 'i':
            me.attributes.new(key, 'INT', 'POINT').data.foreach_set('value', val)
        else:
            me.attributes.new(key, 'FLOAT', 'POINT').data.foreach_set('value', val)
    me.update(calc_edges=True)
    me.validate()
    if mat is not None:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


# ---- Rosette prototypes (shared by every tree in the file) --------------------

def prototype_collection():
    coll = bpy.data.collections.get('Rosette prototypes')
    if coll is not None:
        return coll
    coll = collection('Rosette prototypes')
    mats = materials()
    for i, (age, fruit, flush) in enumerate(foliage.prototypes()):
        m = foliage.rosette(i, age, fruit, flush)
        mesh_object(f'Rosette {i:02d}', m['verts'], m['faces'], coll, mats['leaf'], m['uv'], m['attrs'])
    # Kept out of renders; the instances point at it.
    coll.hide_render = True
    coll.hide_viewport = True
    bpy.context.view_layer.layer_collection.children[coll.name].exclude = False
    return coll


# ---- Wood ----------------------------------------------------------------------

def transport_frames(P, par, kind):
    """Per point: tangent, a parallel-transported normal and path length."""
    n = len(P)
    t = np.zeros((n, 3))
    nor = np.zeros((n, 3))
    s = np.zeros(n)
    for i in range(n):
        p = par[i]
        if p < 0:
            t[i] = UP
            nor[i] = (1., 0., 0.)
            continue
        d = P[i] - P[p]
        L = np.linalg.norm(d)
        t[i] = d/L if L > 1e-9 else t[p]
        m = nor[p] - np.dot(nor[p], t[i])*t[i]
        nor[i] = m/np.linalg.norm(m)
        s[i] = s[p] + L
    # A point's tangent is shared with the segment leading into it; give the
    # root the tangent of its first child.
    return t, nor, s


def fused_wood(tree, coll, voxel):
    P, par, r, kind = tree['points'], tree['parent'], tree['radius'], tree['kind']
    t, nor, s = transport_frames(P, par, kind)
    fuse = max(.012, 2.7*voxel)
    centers, radii, axes, norms, arcs, wound, owner, rooted = [], [], [], [], [], [], [], []
    stubs = set(tree['stubs'])
    for i in range(len(P)):
        p = par[i]
        if p < 0 or r[i] < fuse:
            continue
        a, b = P[p], P[i]
        # A side branch starts at its own size (with a slight collar), not
        # at its parent's: the fillet makes the junction.
        same = tree['branch'][p] == tree['branch'][i] and kind[p] == kind[i]
        ra, rb = (r[p] if same else r[i]*1.12), r[i]
        L = np.linalg.norm(b-a)
        k = max(2, int(np.ceil(L/(.28*min(ra, rb)))))
        u = np.linspace(0, 1, k+1)
        c = a[None]*(1-u[:, None]) + b[None]*u[:, None]
        centers.append(c)
        radii.append(ra*(1-u) + rb*u)
        axes.append(np.repeat(t[i][None], len(u), 0))
        norms.append(np.repeat(nor[i][None], len(u), 0))
        arcs.append(s[p] + u*L)
        wound.append(np.full(len(u), 1. if i in stubs else 0.) * (u > .99))
        owner.append(np.full(len(u), tree['branch'][i]))
        rooted.append(np.full(len(u), kind[i] == 1))
    C = np.concatenate(centers)
    R = np.concatenate(radii)
    # Build the field in Blender: union of spheres, fillet the forks, smooth.
    pts = mesh_object('Wood spheres', C, np.zeros((0, 4), int), coll, attrs={'radius': R})
    g = bpy.data.node_groups.new('Fuse wood', 'GeometryNodeTree')
    g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    N, L = g.nodes.new, g.links.new
    gi, go = N('NodeGroupInput'), N('NodeGroupOutput')
    rad = N('GeometryNodeInputNamedAttribute')
    rad.data_type = 'FLOAT'
    rad.inputs['Name'].default_value = 'radius'
    sdf = N('GeometryNodePointsToSDFGrid')
    sdf.inputs['Voxel Size'].default_value = voxel
    fil = N('GeometryNodeSDFGridFillet')
    fil.inputs['Iterations'].default_value = 4
    mean = N('GeometryNodeSDFGridMean')
    mean.inputs['Width'].default_value = 1
    mean.inputs['Iterations'].default_value = 1
    mesh = N('GeometryNodeGridToMesh')
    L(gi.outputs[0], sdf.inputs['Points'])
    L(rad.outputs[0], sdf.inputs['Radius'])
    L(sdf.outputs[0], fil.inputs['Grid'])
    L(fil.outputs[0], mean.inputs['Grid'])
    L(mean.outputs[0], mesh.inputs['Grid'])
    L(mesh.outputs[0], go.inputs[0])
    pts.modifiers.new('Fuse', 'NODES').node_group = g
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(pts.evaluated_get(dg))
    bpy.data.objects.remove(pts)
    bpy.data.node_groups.remove(g)
    me.name = 'Fused wood'
    V = np.zeros(len(me.vertices)*3, np.float32)
    me.vertices.foreach_get('co', V)
    V = V.reshape(-1, 3).astype(float)
    # Bark coordinates from the sphere that makes the surface there.  The
    # candidates are the nearest centres in each size class: with one tree, a
    # dense run of small spheres (a stub, a root) crowded every trunk sphere
    # out, and the trunk took the stub's bark frame all the way round.
    A, Nn, S = np.concatenate(axes), np.concatenate(norms), np.concatenate(arcs)
    W = np.concatenate(wound)
    trees = []
    edges = (0., .01, .03, .09, np.inf)
    for lo, hi in zip(edges[:-1], edges[1:]):
        ids = np.flatnonzero((R >= lo) & (R < hi))
        if len(ids):
            kd = kdtree.KDTree(len(ids))
            for i in ids:
                kd.insert(C[i], int(i))
            kd.balance()
            trees.append(kd)
    O = np.concatenate(owner)
    # Roots carry on the trunk's bark: coordinates measured from the trunk's
    # axis at the same height, the trunk's girth, and the trunk as owner, so
    # the flare is one bark surface rather than a ring of seams.
    G, Cb, A0 = R.copy(), C.copy(), A.copy()
    rt = np.concatenate(rooted)
    if rt.any():
        tb = tree['branch'][0]
        tk = np.array(sorted((i for i in range(len(P)) if tree['branch'][i] == tb and kind[i] == 0
                              and P[i][2] < P[0][2] + 1.5), key=lambda i: P[i][2]))
        cz = C[rt, 2]
        zt = P[tk, 2]
        Cb[rt, 0], Cb[rt, 1] = np.interp(cz, zt, P[tk, 0]), np.interp(cz, zt, P[tk, 1])
        near = tk[np.clip(np.searchsorted(zt, cz), 0, len(tk)-1)]
        A[rt], Nn[rt] = t[near], nor[near]
        S[rt] = np.interp(cz, zt, s[tk]) + np.minimum(cz - zt[0], 0) + np.maximum(cz - zt[-1], 0)
        G[rt] = np.interp(cz, zt, r[tk])
        O[rt] = tb
    best = np.zeros(len(V), int)
    gap = np.full(len(V), 9.)
    for j, v in enumerate(V):
        # The surface of a union of spheres belongs to the sphere it is least
        # outside of; |distance - R| let a sphere buried in the trunk win
        # wherever its surface ran just under the bark.
        hits = sorted((h for kd in trees for h in kd.find_n(v, 6)), key=lambda h: h[2] - R[h[1]])
        best[j] = hits[0][1]
        # How close another limb's surface comes: small at a fork's crotch.
        for h in hits[1:]:
            if O[h[1]] != O[best[j]]:
                gap[j] = (h[2] - R[h[1]]) - (hits[0][2] - R[best[j]])
                break
    d = V - Cb[best]
    ax = A[best]
    nn = Nn[best]
    bn = np.cross(ax, nn)
    along = np.sum(d*ax, 1)
    bark = np.stack((np.sum(d*nn, 1), np.sum(d*bn, 1), S[best] + along), 1)
    # Knobbly old wood: low swellings that follow the limb, never the voxels.
    ang = np.arctan2(bark[:, 1], bark[:, 0])
    rr = G[best]
    bump = (np.sin(2*ang + .9*bark[:, 2] + 2.) * .6 + np.sin(3*ang + 1.7*bark[:, 2]) * .5 + np.sin(5*ang - 2.3*bark[:, 2] + 1.) * .3
            + np.sin(1.3*ang + 6.1*bark[:, 2]) * .4) * np.clip(rr/.12, 0, 1)
    # The swellings push out from the vertex's own limb, root or not.
    d0, a0 = V - C[best], A0[best]
    radial = unit(d0 - np.sum(d0*a0, 1)[:, None]*a0 + 1e-9)
    V = V + radial*(rr*.035*bump)[:, None]
    me.vertices.foreach_set('co', V.astype(np.float32).ravel())
    me.attributes.new('bark', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', bark.astype(np.float32).ravel())
    me.attributes.new('girth', 'FLOAT', 'POINT').data.foreach_set('value', rr.astype(np.float32))
    wv = W[best] * np.clip(1 - np.abs(along)/np.maximum(rr*.4, 1e-4), 0, 1) * (along > 0)
    me.attributes.new('wound', 'FLOAT', 'POINT').data.foreach_set('value', wv.astype(np.float32))
    seam = np.exp(-np.maximum(gap, 0)/(.06*rr + .002)) * np.clip(rr/.03, 0, 1)
    me.attributes.new('crotch', 'FLOAT', 'POINT').data.foreach_set('value', seam.astype(np.float32))
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    me.update()
    me.materials.clear()
    me.materials.append(materials()['bark'])
    ob = bpy.data.objects.new('Fused wood', me)
    coll.objects.link(ob)
    return ob, fuse


def shoots(tree, coll, fuse):
    """Tubes for wood thinner than the fused surface, one per polyline run."""
    P, par, r, kind, br = tree['points'], tree['parent'], tree['radius'], tree['kind'], tree['branch']
    t, nor, s = transport_frames(P, par, kind)
    children = {}
    for i, p in enumerate(par):
        if p >= 0:
            children.setdefault(p, []).append(i)
    V, F, B, RR = [], [], [], []
    count = 0
    done = np.zeros(len(P), bool)
    for i in range(len(P)):
        p = par[i]
        if p < 0 or done[i] or r[i] >= fuse:
            continue
        # A run starts where a thin point leaves a thick one or a fork.
        run = [p, i]
        done[i] = True
        j = i
        while True:
            nxt = [c for c in children.get(j, []) if br[c] == br[j] and r[c] < fuse and not done[c]]
            if not nxt:
                break
            j = nxt[0]
            done[j] = True
            run.append(j)
        pts = P[run].copy()
        rad = r[run].copy()
        rad[0] = min(rad[0], rad[1]*1.15)
        # Sink the first ring inside the parent so the joint is hidden.
        d0 = unit(pts[1]-pts[0])
        pts[0] = pts[0] - d0*min(rad[1]*1.5, .01)
        sides = 8 if rad.max() > .007 else 6 if rad.max() > .0035 else 5
        tip_closed = not any(br[c] == br[run[-1]] for c in children.get(run[-1], []))
        n = len(pts)
        tt = unit(np.gradient(pts, axis=0))
        ring_n = nor[run]
        ang = np.linspace(0, 2*pi, sides, endpoint=False)
        verts = []
        for k in range(n):
            m = unit(ring_n[k] - np.dot(ring_n[k], tt[k])*tt[k])
            b = np.cross(tt[k], m)
            verts.append(pts[k] + rad[k]*(np.cos(ang)[:, None]*m + np.sin(ang)[:, None]*b))
        verts = np.concatenate(verts)
        a_ = (np.arange(n-1)[:, None]*sides + np.arange(sides)[None, :]).ravel()
        b_ = np.where(a_ % sides == sides-1, a_+1-sides, a_+1)
        faces = np.stack((a_, a_+sides, b_+sides, b_), -1)
        local = np.concatenate([np.stack((rad[k]*np.cos(ang), rad[k]*np.sin(ang), np.full(sides, s[run[k]])), -1) for k in range(n)])
        rads = np.repeat(rad, sides)
        tip = pts[-1] + tt[-1]*rad[-1]*(1.2 if tip_closed else .5)
        verts = np.vstack((verts, tip))
        last = (n-1)*sides + np.arange(sides)
        cap = np.stack((last, np.roll(last, -1), np.full(sides, len(verts)-1), np.full(sides, len(verts)-1)), -1)
        faces = np.vstack((faces, cap))
        local = np.vstack((local, [0, 0, s[run[-1]] + rad[-1]]))
        rads = np.r_[rads, rad[-1]]
        V.append(verts)
        F.append(faces + count)
        B.append(local)
        RR.append(rads)
        count += len(verts)
    if not V:
        return None
    return mesh_object('Shoots', np.concatenate(V), np.concatenate(F), coll, materials()['bark'],
                       attrs={'bark': np.concatenate(B), 'girth': np.concatenate(RR),
                              'wound': np.zeros(count), 'crotch': np.zeros(count)})


# ---- Foliage -------------------------------------------------------------------

def place_rosettes(tree, coll, rng):
    kinds = foliage.prototypes()
    young = [i for i, k in enumerate(kinds) if k[0] == 0 and not k[1] and not k[2]]
    flushing = [i for i, k in enumerate(kinds) if k[2]]
    fruiting = [i for i, k in enumerate(kinds) if k[1]]
    old = [i for i, k in enumerate(kinds) if k[0] > 0]
    pos, rot, scale, proto = [], [], [], []
    for p, d, age, fruit in tree['rosettes']:
        if fruit:
            idx = int(rng.choice(fruiting))
        elif age == 0:
            idx = int(rng.choice(flushing)) if rng.random() < .06 else int(rng.choice(young))
        else:
            idx = int(rng.choice(old))
        # Whorls turn their faces to the sky; older ones less so.
        w = .9 if age == 0 else .35
        z = unit(np.asarray(d) + w*UP + rng.normal(0, .18, 3))
        a = np.array([1., 0., 0.]) if abs(z[0]) < .9 else np.array([0., 1., 0.])
        x = unit(np.cross(a, z))
        y = np.cross(z, x)
        roll = rng.uniform(0, 2*pi)
        x, y = np.cos(roll)*x + np.sin(roll)*y, -np.sin(roll)*x + np.cos(roll)*y
        M = Matrix(np.stack((x, y, z), 1).tolist())
        rot.append(tuple(M.to_euler()))
        pos.append(p)
        scale.append(rng.uniform(.85, 1.15) * (1. if age == 0 else .95))
        proto.append(idx)
    ob = mesh_object('Leaf rosettes', np.array(pos), np.zeros((0, 4), int), coll,
                     attrs={'rot': np.array(rot), 'size': np.array(scale), 'proto': np.array(proto, np.int32)})
    protos = prototype_collection()
    g = bpy.data.node_groups.get('Rosettes on shoots')
    if g is None:
        g = bpy.data.node_groups.new('Rosettes on shoots', 'GeometryNodeTree')
        g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
        g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
        N, L = g.nodes.new, g.links.new
        gi, go = N('NodeGroupInput'), N('NodeGroupOutput')
        ci = N('GeometryNodeCollectionInfo')
        ci.inputs['Collection'].default_value = protos
        ci.inputs['Separate Children'].default_value = True
        ci.inputs['Reset Children'].default_value = True
        ci.transform_space = 'ORIGINAL'
        ins = N('GeometryNodeInstanceOnPoints')
        ins.inputs['Pick Instance'].default_value = True
        L(gi.outputs[0], ins.inputs['Points'])
        L(ci.outputs[0], ins.inputs['Instance'])
        for name, dtype, sock in (('proto', 'INT', 'Instance Index'), ('rot', 'FLOAT_VECTOR', 'Rotation'), ('size', 'FLOAT', 'Scale')):
            a = N('GeometryNodeInputNamedAttribute')
            a.data_type = dtype
            a.inputs['Name'].default_value = name
            L(a.outputs[0], ins.inputs[sock])
        L(ins.outputs[0], go.inputs[0])
    ob.modifiers.new('Rosettes', 'NODES').node_group = g
    return ob


def litter(tree, coll, rng, fruiting):
    """Shed leaves and capsules in the tree well; a few blown onto the walk."""
    mesh = foliage.Mesh()
    w = .44
    n_well, n_walk = int(rng.integers(50, 140)), int(rng.integers(10, 40))
    for k in range(n_well + n_walk):
        if k < n_well:
            x, y = rng.uniform(-w, w, 2)
            z = -.035 + .03*np.exp(-(np.hypot(x, y)/.25)**2)
        else:
            a, d = rng.uniform(0, 2*pi), rng.uniform(.5, 2.6)
            x, y = d*np.cos(a), max(d*np.sin(a), -.7)
            z = 0.
        L = rng.uniform(.07, .12)
        v, f, uv, b = foliage.leaf(rng, L, L*rng.uniform(.26, .34), waves=rng.uniform(3, 4.5),
                                   amp=rng.uniform(.001, .002), fold=rng.uniform(.05, .2),
                                   droop=-rng.uniform(.0, .06), twist=rng.normal(0, .15), nu=12, nv=5)
        yaw = rng.uniform(0, 2*pi)
        R = np.array([[np.cos(yaw), -np.sin(yaw), 0], [np.sin(yaw), np.cos(yaw), 0], [0, 0, 1]])
        flip = 1. if rng.random() < .6 else -1.
        v = v*np.array([1, flip, flip])
        if flip < 0:
            f = f[:, ::-1]
        v = v @ R.T + np.array([x, y, z + .003])
        mesh.add(v, f, uv, part=7., age=3., shade=0., rand=rng.random())
    if fruiting > .05:
        for k in range(int(fruiting*60)):
            x, y = rng.uniform(-w, w, 2)
            z = -.035 + .03*np.exp(-(np.hypot(x, y)/.25)**2)
            for v, f, uv, part in foliage.capsule(rng, rng.random() < .6):
                yaw = rng.uniform(0, 2*pi)
                R = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]]) @ np.array([[np.cos(yaw), -np.sin(yaw), 0], [np.sin(yaw), np.cos(yaw), 0], [0, 0, 1]])
                v = v @ R.T + np.array([x, y, z + .006])
                mesh.add(v, f, uv, part=4. + part, age=2., shade=0., rand=rng.random())
    m = mesh.build()
    return mesh_object('Leaf litter', m['verts'], m['faces'], coll, materials()['leaf'], m['uv'], m['attrs'])


def facade(coll, y, seed):
    """A row of San Francisco house fronts behind the walk, as a backdrop."""
    rng = np.random.default_rng(7000 + seed)
    verts, faces, kind, tint = [], [], [], []
    colours = [(.62, .55, .4), (.6, .6, .56), (.48, .55, .58), (.66, .62, .52), (.5, .54, .46), (.64, .5, .42)]

    def quad(x0, x1, z0, z1, yy, k, t):
        n = len(verts)
        verts.extend([(x0, yy, z0), (x1, yy, z0), (x1, yy, z1), (x0, yy, z1)])
        faces.append((n, n+1, n+2, n+3))
        kind.extend([k]*4)
        tint.extend([t]*4)
    x = -rng.uniform(4, 7.6) - 7.6
    while x < 16:
        w, h = 7.6, rng.uniform(8., 10.5)
        t = colours[rng.integers(len(colours))]
        yy = y + rng.uniform(0, .3)
        quad(x, x + w, -.2, h, yy, 0., t)
        quad(x - .02, x + w + .02, h - .5, h - .2, yy - .18, 1., t)        # cornice
        quad(x + .3, x + 3., .02, 2.4, yy - .02, 3., t)                     # garage door
        quad(x + 4.4, x + 5.5, .02, 2.3, yy - .02, 2., t)                   # entry
        quad(x + 4.25, x + 5.65, .02, 2.45, yy - .01, 1., t)
        for floor in range(2):
            z0 = 3.2 + floor*2.9
            if z0 + 2. > h - .6:
                break
            for c in (1.6, 4.0, 6.2):
                quad(x + c - .62, x + c + .62, z0 - .12, z0 + 1.95, yy - .03, 1., t)
                quad(x + c - .5, x + c + .5, z0, z0 + 1.8, yy - .04, 2., t)
                quad(x + c - .5, x + c + .5, z0 + .86, z0 + .94, yy - .05, 1., t)
        x += w
    tint_v = np.array(tint)
    return mesh_object('House fronts', verts, np.array(faces), coll, materials()['facade'],
                       attrs={'kind': np.array(kind), 'tint': tint_v}, smooth=False)


# ---- Setting ---------------------------------------------------------------------

def sidewalk(coll, half_length=6., cutouts=(0.,)):
    """A San Francisco sidewalk: concrete, 3 ft tree wells, curb, asphalt."""
    mats = materials()
    curb_y, walk_y1 = -.75, 3.2
    w = .46  # half of a 3 ft well

    def slab(name, x0, x1, y0, y1, z, mat, nx=2, ny=2):
        xs, ys = np.linspace(x0, x1, nx), np.linspace(y0, y1, ny)
        X, Y = np.meshgrid(xs, ys, indexing='ij')
        verts = np.stack((X, Y, np.full_like(X, z)), -1).reshape(-1, 3)
        return mesh_object(name, verts, foliage.grid_faces(nx, ny)[:, ::-1], coll, mat)
    # Concrete around each well: cut it into strips so the wells stay open.
    xs = sorted(cutouts)
    edges = [-half_length] + [e for c in xs for e in (c-w, c+w)] + [half_length]
    for k in range(0, len(edges), 2):
        slab('Sidewalk', edges[k], edges[k+1], curb_y, walk_y1, 0., mats['concrete'])
    for c in xs:
        slab('Sidewalk', c-w, c+w, curb_y, -w, 0., mats['concrete'])
        slab('Sidewalk', c-w, c+w, w, walk_y1, 0., mats['concrete'])
        well = slab('Tree well', c-w, c+w, -w, w, -.035, mats['soil'], 24, 24)
        # Soil humps up over the root flare.
        v = np.zeros(len(well.data.vertices)*3)
        well.data.vertices.foreach_get('co', v)
        v = v.reshape(-1, 3)
        dist = np.hypot(v[:, 0]-c, v[:, 1])
        v[:, 2] += .03*np.exp(-(dist/.25)**2)
        well.data.vertices.foreach_set('co', v.ravel())
        well.data.update()
    # Curb face and gutter, then the road.
    verts = np.array([[-half_length, curb_y, 0], [half_length, curb_y, 0],
                      [half_length, curb_y, -.15], [-half_length, curb_y, -.15]])
    mesh_object('Curb', verts, np.array([[0, 1, 2, 3]]), coll, mats['concrete'])
    slab('Gutter', -half_length, half_length, curb_y-.45, curb_y, -.15, mats['concrete'])
    slab('Road', -60, 60, -40, curb_y-.45, -.15, mats['asphalt'])
    slab('Verge', -60, 60, walk_y1, 60, -.002, mats['verge'])


def figure(coll, location):
    """A neutral 1.75 m scale figure."""
    mat = materials()['figure']
    x, y = location[0], location[1]
    parts = [((0, 0, 1.62), .105, 1.0), ((0, 0, 1.25), .17, 1.9), ((0, 0, .95), .15, 1.1),
             ((-.09, 0, .5), .075, 5.6), ((.09, 0, .5), .075, 5.6),
             ((-.24, 0, 1.12), .05, 5.6), ((.24, 0, 1.12), .05, 5.6)]
    for (px, py, pz), r, sz in parts:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=r, location=(x+px, y+py, pz))
        o = bpy.context.object
        o.scale = (1, .75, sz)
        o.data.materials.append(mat)
        for c in o.users_collection:
            c.objects.unlink(o)
        coll.objects.link(o)
        o.name = 'Scale figure'
    # Legs touch the ground at z=0 (0.5 - 0.075*5.6 = 0.08: feet below).
    return coll


def make(seed, origin=(0., 0., 0.), parent=None, setting=True):
    """Grow seed's tree at origin. Returns its stats and collection."""
    tree = growth.victorian_box(seed)
    stats = dict(tree['stats'])
    coll = collection(f'Victorian box {seed}', parent)
    rng = np.random.default_rng([seed, 7])
    r_breast = stats['dbh_in']*.0254/2
    voxel = float(np.clip(r_breast/26, .0032, .0075))
    wood, fuse = fused_wood(tree, coll, voxel)
    thin = shoots(tree, coll, fuse)
    leaves = place_rosettes(tree, coll, rng)
    fallen = litter(tree, coll, rng, stats['fruiting'])
    for ob in (wood, thin, leaves, fallen):
        if ob is not None:
            ob.location = origin
    stats.update(voxel_m=round(voxel, 4), fused_vertices=len(wood.data.vertices),
                 shoot_vertices=len(thin.data.vertices) if thin else 0)
    P = tree['points']
    crown = np.array([p for p, *_ in tree['rosettes']])
    stats['crown_bounds_m'] = [crown.min(0).round(2).tolist(), crown.max(0).round(2).tolist()]
    coll['victorian_box_seed'] = seed
    return stats, coll, tree
