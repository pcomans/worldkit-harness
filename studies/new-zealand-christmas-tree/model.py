"""Build one seeded New Zealand Christmas tree as an editable Blender scene."""
from math import pi
import bpy
import numpy as np
from mathutils import Quaternion, Vector
import growth
import shoot
import surface

PROTOTYPES = 10


def unit(v):
    return v/np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def mesh(name, verts, faces, mats=(), attrs=None, link=True, mat_index=None):
    me = bpy.data.meshes.new(name)
    v = np.asarray(verts, np.float32).reshape(-1, 3)
    if isinstance(faces, np.ndarray):
        sizes = np.full(len(faces), faces.shape[1] if faces.ndim == 2 else 0)
        flat = faces.astype(np.int32).ravel()
    else:   # a list of polygons of any size
        sizes = np.array([len(p) for p in faces], int)
        flat = np.array([i for p in faces for i in p], np.int32)
    me.vertices.add(len(v)); me.vertices.foreach_set('co', v.ravel())
    if len(sizes):
        me.loops.add(len(flat)); me.loops.foreach_set('vertex_index', flat)
        me.polygons.add(len(sizes))
        me.polygons.foreach_set('loop_start', np.r_[0, np.cumsum(sizes)[:-1]].astype(np.int32))
        me.polygons.foreach_set('use_smooth', np.ones(len(sizes), bool))
        if mat_index is not None:
            me.polygons.foreach_set('material_index', np.asarray(mat_index, np.int32))
    for key, (kind, data) in (attrs or {}).items():
        a = me.attributes.new(key, kind, 'POINT')
        a.data.foreach_set('vector' if kind == 'FLOAT_VECTOR' else 'value',
                           np.asarray(data, np.float32).ravel())
    me.update(calc_edges=True)
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    if link:
        bpy.context.scene.collection.objects.link(ob)
    return ob


# ---------------------------------------------------------------- wood

def _resample(p, r, spacing):
    """Cubic Hermite through the nodes, sampled about every `spacing` m."""
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    d = np.gradient(p, axis=0)
    out_p, out_r = [p[:1]], [r[:1]]
    for i in range(len(p) - 1):
        k = max(1, int(np.ceil(seg[i]/spacing)))
        t = (np.arange(1, k + 1)/k)[:, None]
        h00 = 2*t**3 - 3*t**2 + 1; h10 = t**3 - 2*t**2 + t
        h01 = -2*t**3 + 3*t**2; h11 = t**3 - t**2
        out_p.append(h00*p[i] + h10*d[i] + h01*p[i+1] + h11*d[i+1])
        out_r.append(r[i] + (r[i+1] - r[i])*t[:, 0])
    return np.concatenate(out_p), np.concatenate(out_r)


def union_wood(tree):
    """Swelling below codominant forks: two stems of near equal size grow
    a broadened, ridged union rather than meeting like pipes."""
    pos, rad, par = tree.pos, tree.radius, tree.parent
    n = len(pos)
    kids = [[] for _ in range(n)]
    for i in range(1, n):
        kids[par[i]].append(i)
    swell = np.zeros(n)
    for f in range(n):
        if len(kids[f]) < 2 or rad[f] < .02:
            continue
        r = sorted((rad[k] for k in kids[f]), reverse=True)
        if r[1] < .7*r[0]:
            continue
        amp = .14*(r[1]/r[0])
        reach = 2.5*rad[f]
        i, d = f, 0.
        while i > 0 and d < reach:
            swell[i] = max(swell[i], amp*(1 - d/reach))
            d += np.linalg.norm(pos[i] - pos[par[i]]); i = par[i]
    return swell


def stakes(tree):
    """A young street tree stands between two nursery stakes, held by a
    figure-eight rubber tie: the city plants and stakes them that way."""
    if not tree.stats.get('young'):
        return None
    wood_m = surface.stake()
    obs = []
    for sx in (-1, 1):
        x = sx*.32
        verts, faces = [], []
        h, w = 2.1, .025
        for z0, z1 in ((-.4, h),):
            i = len(verts)
            for (dx, dy) in ((-w, -w), (w, -w), (w, w), (-w, w)):
                verts.append((x + dx, dy, z0)); verts.append((x + dx, dy, z1))
            for k in range(4):
                a0, a1 = 2*k, 2*((k + 1) % 4)
                faces.append((i + a0, i + a1, i + a1 + 1, i + a0 + 1))
            faces.append((i + 1, i + 3, i + 5, i + 7))
        obs.append(mesh('Nursery stake', verts, faces, [wood_m]))
    # The tie runs from each stake round the stem.
    tie = surface.strap()
    r = float(np.interp(1.2, tree.pos[tree.chains[0], 2], tree.radius[tree.chains[0]])) + .006
    for z in (1.45,):
        c = np.array([float(np.interp(z, tree.pos[tree.chains[0], 2], tree.pos[tree.chains[0], 0])),
                      float(np.interp(z, tree.pos[tree.chains[0], 2], tree.pos[tree.chains[0], 1])), z])
        a = np.linspace(0, 2*pi, 17)[:-1]
        loop = np.stack([c[0] + r*np.cos(a), c[1] + r*np.sin(a)*.8, np.full(16, z)], 1)
        pts = np.concatenate([[[-.32 + .03, 0, z]], loop[[8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8]], [[.32 - .03, 0, z]]])
        v, f = [], []
        for j, p in enumerate(pts):
            v.extend([(p[0], p[1], p[2] - .02), (p[0], p[1], p[2] + .02)])
            if j:
                k = 2*j
                f.append((k - 2, k, k + 1, k - 1))
        obs.append(mesh('Nursery strap', v, f, [tie]))
    return obs


def bark_scale(r):
    """Bark pattern scale for wood of radius r: thick wood has wider ridges
    and fewer of them round it."""
    return (.1/np.maximum(r, .02))**.6


def bark_coords(a, R, s, rng):
    """Bark coordinates on a tube: round the ring scaled by the local
    radius, along it by the tube's typical radius (a scale that varied
    along the tube would squeeze the pattern into bands), offset per tube."""
    k = bark_scale(R)
    kz = .8*bark_scale(np.median(R))
    n = len(R)
    return np.stack([np.cos(a)[None, :]*(R*k)[:, None], np.sin(a)[None, :]*(R*k)[:, None],
                     np.broadcast_to((s + rng.uniform(0, 50))*kz, (n, len(a)))], -1).reshape(-1, 3)


def wood(tree, rng):
    """Tubes for every chain, with collars at forks, an irregular fluted
    section, and buttressed flare at the root."""
    pos, rad, par = tree.pos, tree.radius, tree.parent
    rad = rad*(1 + union_wood(tree))
    has_kids = np.zeros(len(pos), bool)
    has_kids[par[par >= 0]] = True
    groups = {'Trunk and limbs': [[], [], [], []], 'Branches': [[], [], [], []]}
    counts = {k: 0 for k in groups}
    for chain in tree.chains:
        if len(chain) < 2:
            continue
        p = pos[chain].copy(); r = rad[chain].copy()
        child = par[chain[0]] >= 0 and chain[0] != chain[1] and len(chain) > 1 and chain[0] == par[chain[1]]
        root = chain[0] == 0
        if child and not root:
            r[0] = r[1]
        rmax = r.max()
        spacing = float(np.clip(rmax*.18, .012, .05)) if rmax > .03 else .05
        P, R = _resample(p, r, spacing)
        if has_kids[chain[-1]] and R[-1] > .004:
            # An axis that ends at a fork (its leading shoot was cut back)
            # closes in a rounded end inside the junction, not an open pipe.
            t_end = unit(P[-1] - P[-2])
            u = np.linspace(0, 1, 7)[1:]
            P = np.vstack([P, P[-1] + t_end*R[-1]*.8*u[:, None]])
            R = np.r_[R, R[-1]*np.sqrt(np.maximum(1 - u**2, 0)) + 1e-4]
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
        if child and not root:
            # Branch collar: the junction swells into the parent.
            R = R*(1 + .32*np.exp(-arc/(2.2*R[0] + 1e-4)))
        sides = int(np.clip(round(2*pi*rmax/.013), 6, 112))
        sides += sides % 2
        a = np.arange(sides)*2*pi/sides
        tan = unit(np.gradient(P, axis=0))
        n = np.array([1., 0., 0.]) if abs(tan[0, 0]) < .9 else np.array([0., 1., 0.])
        normals = []
        for d in tan:
            n = unit(n - d*np.dot(n, d)); normals.append(n)
        N = np.array(normals); B = np.cross(tan, N)
        ph = rng.uniform(0, 2*pi, 6)
        A = np.clip(rmax/.12, .25, 1.)[None]
        s = arc[:, None]
        # Fluting and lumps: pohutukawa stems read as fused, ropy wood.
        k = (1 + A*(.075*np.sin(3*a + ph[0] + .9*s) + .045*np.sin(5*a + ph[1] - 1.4*s)
                    + .03*np.sin(8*a + ph[2] + 2.3*s) + .015*np.sin(13*a + ph[3] - 3.1*s))
             + .02*np.sin(.7*s*6 + ph[4]))
        if root:
            z = P[:, 2:3]
            # The skeleton already flares; here the flare splits into
            # buttress roots running into the cutout.
            w = np.clip((.55 - z)/.75, 0, 1)**1.7
            # broad, rounded buttresses: no thin fins
            lobes = .3*(.5 + .5*np.sin(5*a + ph[5]))**1.5 + .22*(.5 + .5*np.sin(3*a + ph[0] + 1))**1.5
            k = k*(1 + w*(.04 + lobes))
        rr = R[:, None]*k
        V = P[:, None, :] + rr[:, :, None]*(np.cos(a)[None, :, None]*N[:, None, :] + np.sin(a)[None, :, None]*B[:, None, :])
        V = V.reshape(-1, 3)
        idx = np.arange((len(P) - 1)*sides)
        nxt = np.where(idx % sides == sides - 1, idx + 1 - sides, idx + 1)
        F = np.stack([idx, nxt, nxt + sides, idx + sides], 1)
        co = bark_coords(a, R, s, rng)
        rr_attr = np.repeat(R, sides)
        g = groups['Trunk and limbs' if rmax > .03 else 'Branches']
        key = 'Trunk and limbs' if rmax > .03 else 'Branches'
        g[0].append(V); g[1].append(F + counts[key]); g[2].append(co); g[3].append(rr_attr)
        counts[key] += len(V)
    # Surface roots: the buttresses run on as low roots across the cutout
    # and dive under the soil before its edge; the paving is not lifted.
    R0 = float(rad[0])
    g = groups['Trunk and limbs']
    for i in range(int(rng.integers(4, 8))):
        az = 2*pi*(i + rng.uniform(-.3, .3))/7 + rng.uniform(0, .5)
        out = np.array([np.cos(az), np.sin(az), 0.])
        L = rng.uniform(.45, .85) + R0
        t = np.linspace(0, 1, 24)[:, None]
        side = np.cross(out, [0, 0, 1.])
        wig = rng.normal(0, .06); wf = rng.uniform(1, 2)
        Rk = rng.uniform(.28, .42)
        sides = 20
        a = np.arange(sides)*2*pi/sides
        for _ in range(40):
            P = out*R0*.55 + out*L*t + side*wig*np.sin(pi*t*wf)
            P[:, 2] = .4*R0*np.clip(1 - t[:, 0]/.4, 0, 1)**1.6 + .01 - .07*t[:, 0]**2
            R = R0*Rk*(1 - .75*t[:, 0]**.8)
            tan = unit(np.gradient(P, axis=0))
            N = unit(np.cross(tan, side)); B = np.cross(tan, N)
            rr = R[:, None]*np.ones(sides)
            V = P[:, None, :] + rr[:, :, None]*(np.cos(a)[None, :, None]*N[:, None, :]*.62
                                                + np.sin(a)[None, :, None]*B[:, None, :])
            V = V.reshape(-1, 3)
            if np.abs(V[:, :2]).max() <= growth.WELL - .03:
                break
            L *= .93         # the root is shorter: it stays in the cutout
        else:
            raise ValueError(f'seed {tree.seed}: a surface root cannot fit the cutout')
        idx = np.arange(23*sides)
        nxt = np.where(idx % sides == sides - 1, idx + 1 - sides, idx + 1)
        F = np.stack([idx, nxt, nxt + sides, idx + sides], 1)
        s_ = np.linalg.norm(P - P[0], axis=1)[:, None]
        co = bark_coords(a, R, s_, rng)
        g[0].append(V); g[1].append(F + counts['Trunk and limbs']); g[2].append(co)
        g[3].append(np.repeat(np.maximum(R, .06), sides))
        counts['Trunk and limbs'] += len(V)
    mat = surface.bark()
    obs = []
    for name, (V, F, co, rr) in groups.items():
        if not V:
            continue
        F = np.concatenate(F)
        ob = mesh(name, np.concatenate(V), F, [mat],
                  {'barkco': ('FLOAT_VECTOR', np.concatenate(co)), 'rad': ('FLOAT', np.concatenate(rr))})
        if name == 'Trunk and limbs':
            # The renderer dices the thick wood to about a pixel, so the
            # bark's furrows and ridges are real relief, close up or far.
            d = ob.modifiers.new('Bark relief', 'SUBSURF')
            d.subdivision_type = 'SIMPLE'
            d.levels = 0
            d.use_adaptive_subdivision = True
            d.adaptive_space = 'PIXEL'
            d.adaptive_pixel_size = 1.
        obs.append(ob)
    return obs


# ---------------------------------------------------------------- foliage

def prototypes(bloom):
    """Shoot cluster meshes; with bloom, a flowering twin of each follows."""
    twig = surface.twig(); leaf = surface.leaf()
    flower = surface.flower() if bloom else None
    out = []
    for flowering in ([False, True] if bloom else [False]):
        for i in range(PROTOTYPES):
            c = shoot.cluster(i, flowering)
            nw, nl, nf = len(c['wood_verts']), len(c['leaf_verts']), len(c['flower_verts'])
            V = np.vstack([c['wood_verts'], c['leaf_verts'], c['flower_verts']])
            F = np.vstack([c['wood_faces'], c['leaf_faces'] + nw, c['flower_faces'] + nw + nl])
            mi = np.r_[np.zeros(len(c['wood_faces'])), np.ones(len(c['leaf_faces'])),
                       np.full(len(c['flower_faces']), 2)]
            uv = np.zeros((len(V), 3)); uv[nw:nw + nl, :2] = c['leaf_uv']
            z = np.zeros
            attrs = {'rad': ('FLOAT', np.r_[c['wood_radius'], z(nl + nf)]),
                     'leafuv': ('FLOAT_VECTOR', uv),
                     'age': ('FLOAT', np.r_[np.ones(nw), c['leaf_age'], z(nf)]),
                     'lrand': ('FLOAT', np.r_[z(nw), c['leaf_rand'], z(nf)]),
                     'st': ('FLOAT', np.r_[z(nw + nl), c['flower_t']]),
                     'frand': ('FLOAT', np.r_[z(nw + nl), c['flower_rand']])}
            mats = [twig, leaf] + ([flower] if bloom else [])
            name = ('Flowering shoot cluster %d' if flowering else 'Shoot cluster %d') % i
            out.append(mesh(name, V, F, mats, attrs, link=False, mat_index=mi))
    return out


def foliage(tree, rng, bloom=0.):
    """Instance shoot clusters on the tree's sites. `bloom` (0-1) is the
    share of sites in flower, favouring the sunny outer crown."""
    protos = prototypes(bloom > 0)
    k = len(tree.sites)
    which = rng.integers(0, PROTOTYPES, k)
    flowering = rng.random(k) < bloom*(.35 + .9*tree.site_light)
    if bloom > 0:
        which = which + PROTOTYPES*flowering
    rolls = rng.uniform(0, 2*pi, k)
    obs = []
    for i, proto in enumerate(protos):
        sel = np.flatnonzero(which == i)
        if not len(sel):
            continue
        eul = []
        for j in sel:
            q = Vector(tree.site_dir[j]).to_track_quat('Z', 'Y') @ Quaternion((0, 0, 1), rolls[j])
            eul.append(tuple(q.to_euler()))
        ob = mesh('Shoot sites %d' % i, tree.sites[sel], np.zeros((0, 4)), [],
                  {'rot': ('FLOAT_VECTOR', np.array(eul)), 'size': ('FLOAT', tree.site_size[sel])})
        g = bpy.data.node_groups.new('Shoot instances %d' % i, 'GeometryNodeTree')
        g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
        g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
        new, link = g.nodes.new, g.links.new
        info = new('GeometryNodeObjectInfo'); info.inputs['Object'].default_value = proto
        inst = new('GeometryNodeInstanceOnPoints')
        link(new('NodeGroupInput').outputs[0], inst.inputs['Points'])
        link(info.outputs['Geometry'], inst.inputs['Instance'])
        for name, dtype, sock in (('rot', 'FLOAT_VECTOR', 'Rotation'), ('size', 'FLOAT', 'Scale')):
            a = new('GeometryNodeInputNamedAttribute'); a.data_type = dtype
            a.inputs['Name'].default_value = name
            link(a.outputs[0], inst.inputs[sock])
        link(inst.outputs[0], new('NodeGroupOutput').inputs[0])
        ob.modifiers.new('Shoots', 'NODES').node_group = g
        obs.append(ob)
    return obs


def aerial_roots(tree):
    if not tree.roots:
        return None
    hc = bpy.data.hair_curves.new('Aerial roots')
    sizes = [len(r) for r in tree.roots]
    hc.add_curves(sizes)
    hc.position_data.foreach_set('vector', np.concatenate(tree.roots).astype(np.float32).ravel())
    rad = np.concatenate([np.linspace(r, r*.55, n) for r, n in zip(tree.root_radius, sizes)])
    ra = hc.attributes.get('radius') or hc.attributes.new('radius', 'FLOAT', 'POINT')
    ra.data.foreach_set('value', rad.astype(np.float32))
    hc.materials.append(surface.aerial_root())
    ob = bpy.data.objects.new('Aerial roots', hc)
    bpy.context.scene.collection.objects.link(ob)
    return ob


# ---------------------------------------------------------------- setting

def sidewalk():
    """A San Francisco sidewalk with a square cutout; the road is at -Y."""
    well = .6
    curb = -1.25
    back = 4.2
    conc = surface.concrete()
    v, f = [], []

    def quad(x0, x1, y0, y1, z=0.):
        i = len(v); v.extend([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)]); f.append((i, i+1, i+2, i+3))
    quad(-40, 40, curb, -well); quad(-40, 40, well, back)
    quad(-40, -well, -well, well); quad(well, 40, -well, well)
    i = len(v); v.extend([(-40, curb, -.16), (40, curb, -.16), (40, curb, 0), (-40, curb, 0)]); f.append((i, i+1, i+2, i+3))
    for (a, b) in (((-well, -well), (well, -well)), ((well, -well), (well, well)),
                   ((well, well), (-well, well)), ((-well, well), (-well, -well))):
        i = len(v); v.extend([(*a, -.06), (*b, -.06), (*b, 0), (*a, 0)]); f.append((i, i+1, i+2, i+3))
    mesh('Sidewalk', v, f, [conc])
    mesh('Road', [(-60, -60, -.16), (60, -60, -.16), (60, curb, -.16), (-60, curb, -.16)], [(0, 1, 2, 3)], [surface.asphalt()])
    mesh('Lawn', [(-60, back, 0.), (60, back, 0.), (60, 60, 0.), (-60, 60, 0.)], [(0, 1, 2, 3)], [surface.lawn()])
    n = 40
    g = np.linspace(-well, well, n)
    X, Y = np.meshgrid(g, g)
    rr = np.random.default_rng(3)
    Z = -.045 + .012*rr.random(X.shape)
    idx = np.arange(n*n).reshape(n, n)[:-1, :-1].ravel()
    mesh('Tree well', np.stack([X, Y, Z], -1).reshape(-1, 3), np.stack([idx, idx+1, idx+1+n, idx+n], 1), [surface.soil()])


def litter(tree, rng):
    """Fallen leaves in the well and on the pavement under the crown."""
    V, F, R = [], [], []
    n = 0
    lo, hi = tree.sites.min(0), tree.sites.max(0)
    for k in range(700):
        if k < 260:
            p = np.array([rng.uniform(-.58, .58), rng.uniform(-.58, .58), -.03])
        else:
            p = np.array([rng.uniform(lo[0], hi[0]), rng.uniform(max(lo[1], -1.2), min(hi[1], 4.)), .002])
        v, q, uv = shoot.leaf(rng, rng.uniform(.05, .085), False)
        a = rng.uniform(0, 2*pi)
        Rz = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
        v = v*np.array([1, 1, .4]) @ Rz.T + p
        V.append(v); F.append(q + n); R.append(np.full(len(v), rng.random())); n += len(v)
    mesh('Leaf litter', np.concatenate(V), np.concatenate(F), [surface.litter()],
         {'lrand': ('FLOAT', np.concatenate(R))})


def figure(location):
    """A plain 1.75 m human figure for scale."""
    mat = surface.figure()
    parts = []

    def capsule(a, b, r):
        a, b = np.array(a, float), np.array(b, float)
        pts = np.linspace(a, b, 8)
        v, f = shoot.tube(pts, np.full(8, r), 16)
        cap = []
        for end, d in ((a, a - b), (b, b - a)):
            i = len(v); v = np.vstack([v, end + unit(d)*r*.9])
            ring = np.arange(16) + (0 if end is a else 7*16)
            cap.extend([(a_, b_, i) for a_, b_ in zip(ring, np.roll(ring, -1))])
        return v, [tuple(q) for q in f] + cap
    x, y = location
    spec = [((x-.09, y, .05), (x-.1, y, .86), .062), ((x+.09, y, .05), (x+.1, y, .86), .062),
            ((x, y, .9), (x, y, 1.42), .16), ((x-.21, y, 1.4), (x-.25, y, .8), .045),
            ((x+.21, y, 1.4), (x+.25, y, .8), .045), ((x, y, 1.47), (x, y, 1.53), .035)]
    V, F, n = [], [], 0
    for a, b, r in spec:
        v, f = capsule(a, b, r)
        V.append(v); F.extend([tuple(int(i) + n for i in p) for p in f]); n += len(v)
    head = np.array([x, y, 1.64])
    u, w = np.meshgrid(np.linspace(0, pi, 12), np.linspace(0, 2*pi, 17)[:-1], indexing='ij')
    hv = head + .11*np.stack([np.sin(u)*np.cos(w), np.sin(u)*np.sin(w)*.85, np.cos(u)*1.02], -1).reshape(-1, 3)
    idx = np.arange(11*16).reshape(11, 16)
    hf = np.stack([idx, np.roll(idx, -1, 1), np.roll(idx, -1, 1) + 16, idx + 16], -1).reshape(-1, 4)
    V.append(hv); F.extend([tuple(int(i) + n for i in p) for p in hf])
    return mesh('Scale figure 1.75 m', np.concatenate(V), F, [mat])


def make(seed, bloom=0.):
    tree = growth.grow(seed)
    rng = np.random.default_rng(np.random.SeedSequence([seed, 77]).generate_state(1)[0])
    wood(tree, rng)
    foliage(tree, rng, bloom)
    aerial_roots(tree)
    stakes(tree)
    sidewalk()
    litter(tree, rng)
    return tree


def organise(scene):
    groups = {'Tree wood': ('Trunk and limbs', 'Branches'), 'Tree foliage': ('Shoot sites',),
              'Aerial roots': ('Aerial roots',), 'Sidewalk': ('Sidewalk', 'Road', 'Lawn', 'Tree well', 'Leaf litter', 'Nursery'),
              'Scale': ('Scale figure',)}
    for gname, prefixes in groups.items():
        col = bpy.data.collections.new(gname); scene.collection.children.link(col)
        for ob in list(scene.collection.objects):
            if ob.name.startswith(prefixes):
                col.objects.link(ob); scene.collection.objects.unlink(ob)
