"""Procedural materials: bark, twigs, leaves, capsules and the sidewalk.

Nothing is sampled from photographs; every pattern is a shader network.
"""
import bpy


class Graph:
    """Small helper over a node tree: a material's, or a geometry node
    group's (texture, math and ramp nodes are shared between the two)."""

    def __init__(self, name, geometry=False):
        self.geo = geometry
        if geometry:
            self.nt = bpy.data.node_groups.new(name, 'GeometryNodeTree')
            self.nt.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
            self.nt.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
            self.gin = self.nt.nodes.new('NodeGroupInput')
            self.gout = self.nt.nodes.new('NodeGroupOutput')
            return
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.nt = self.m.node_tree
        self.bsdf = self.nt.nodes['Principled BSDF']
        self.out = self.nt.nodes['Material Output']

    def node(self, kind, **props):
        n = self.nt.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, src, dst):
        self.nt.links.new(src, dst)

    def put(self, sock, v):
        if hasattr(v, 'is_output'):
            self.link(v, sock)
        else:
            sock.default_value = v

    def attr(self, name, kind='Fac'):
        if self.geo:
            n = self.node('GeometryNodeInputNamedAttribute', data_type='FLOAT_VECTOR' if kind == 'Vector' else 'FLOAT')
            n.inputs['Name'].default_value = name
            return n.outputs['Attribute']
        n = self.node('ShaderNodeAttribute', attribute_name=name)
        return n.outputs[kind]

    def math(self, op, a, b=0., c=None, clamp=False):
        n = self.node('ShaderNodeMath', operation=op, use_clamp=clamp)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        if c is not None:
            self.put(n.inputs[2], c)
        return n.outputs[0]

    def vec(self, op, a, b=(0, 0, 0)):
        n = self.node('ShaderNodeVectorMath', operation=op)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        return n.outputs[0] if op not in ('LENGTH', 'DOT_PRODUCT') else n.outputs[1]

    def noise(self, vec, scale, detail=4., rough=.55, out='Fac', dims='3D', w=0., distortion=0.):
        n = self.node('ShaderNodeTexNoise', noise_dimensions=dims)
        self.put(n.inputs['Vector'], vec)
        self.put(n.inputs['Scale'], scale)
        self.put(n.inputs['Detail'], detail)
        self.put(n.inputs['Roughness'], rough)
        self.put(n.inputs['Distortion'], distortion)
        if dims == '4D':
            self.put(n.inputs['W'], w)
        return n.outputs[out]

    def voronoi(self, vec, scale, feature='F1', out='Distance', rand=1.):
        n = self.node('ShaderNodeTexVoronoi', feature=feature, voronoi_dimensions='3D')
        self.put(n.inputs['Vector'], vec)
        self.put(n.inputs['Scale'], scale)
        self.put(n.inputs['Randomness'], rand)
        return n.outputs[out]

    def ramp(self, fac, stops, interp='LINEAR'):
        n = self.node('ShaderNodeValToRGB')
        n.color_ramp.interpolation = interp
        self.put(n.inputs[0], fac)
        els = n.color_ramp.elements
        for i, (t, c) in enumerate(stops):
            e = els[i] if i < 2 else els.new(t)
            e.position = t
            e.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return n.outputs[0]

    def mix(self, a, b, f, blend='MIX'):
        n = self.node('ShaderNodeMix', data_type='RGBA', blend_type=blend)
        self.put(n.inputs[0], f)
        self.put(n.inputs[6], a)
        self.put(n.inputs[7], b)
        return n.outputs[2]

    def range(self, v, a, b, c=0., d=1., interp='LINEAR'):
        n = self.node('ShaderNodeMapRange', interpolation_type=interp)
        self.put(n.inputs[0], v)
        for i, x in zip((1, 2, 3, 4), (a, b, c, d)):
            self.put(n.inputs[i], x)
        return n.outputs[0]

    def smooth(self, v, a, b):
        return self.range(v, a, b, 0., 1., 'SMOOTHSTEP')

    def set(self, name, v):
        self.put(self.bsdf.inputs[name], v)


def relief(g, rough_share, seed_offset):
    """The bark's height field, shared by the material and the displacement.

    Vertex attributes from model.py: barkco (seamless cylindrical coords,
    metres), girth (branch radius, m), height (m above the sidewalk).
    Returns named sockets; `h` is the height (0..~1.3) and `amp` the
    displacement in metres per unit height. growth.bark_lift() mirrors the
    amplitude and the mean height so the trunk is calibrated with its bark."""
    f = {}
    co = g.attr('barkco', 'Vector')
    girth = g.attr('girth')
    height = g.attr('height')
    co = g.vec('ADD', co, (seed_offset, seed_offset * .7, seed_offset * 1.3))
    warp = g.vec('MULTIPLY', g.noise(g.vec('MULTIPLY', co, (1, 1, .3)), 3., 3, .5, 'Color'), (.025, .025, .1))
    co = g.vec('ADD', co, warp)
    along = lambda k: g.vec('MULTIPLY', co, (1, 1, k))
    f['co'], f['girth'], f['height'] = co, girth, height

    # Where the outer bark persists: thick, low wood keeps most of it, and
    # an old trunk below the crown is never bare.
    thick = g.smooth(girth, .025, .12)
    # Its upper edge is ragged: long tongues of outer bark run up into
    # the smooth bark, and windows of smooth bark reach down.
    tongue = g.math('MULTIPLY', g.math('SUBTRACT', g.noise(along(.04), 7., 3, .6), .5), 2.4)
    low = g.math('SUBTRACT', 1., g.math('MULTIPLY', g.smooth(g.math('SUBTRACT', height, tongue), 1.5, 6.), .7))
    cover = g.math('MULTIPLY', g.math('MULTIPLY', thick, low), rough_share * 1.2, clamp=True)
    floor = g.math('MULTIPLY', g.math('MULTIPLY', g.smooth(girth, .025, .07),
                                      g.math('SUBTRACT', 1., g.smooth(height, 1.6, 3.2))), rough_share * .8)
    cover = g.math('MAXIMUM', cover, floor)
    # Windows of smooth underbark are long and vertical, ragged at the edge.
    patch = g.range(g.noise(along(.14), 2.6, 5, .6), .3, .7)
    ragged = g.math('MULTIPLY', g.math('SUBTRACT', g.noise(along(.12), 26, 4, .65), .5), .35)
    patch = g.math('ADD', patch, ragged)
    # Across the edge of the old bark it breaks into strips and islands,
    # not a clean line.
    f['edge_zone'] = edge_zone = g.math('MULTIPLY', g.smooth(cover, .05, .35), g.math('SUBTRACT', 1., g.smooth(cover, .6, .95)))
    islands = g.math('SUBTRACT', g.noise(along(.3), 5.5, 3, .6), .5)
    patch = g.math('ADD', patch, g.math('MULTIPLY', islands, g.math('MULTIPLY', edge_zone, 1.1)))
    f['cover'] = cover
    thresh = g.math('SUBTRACT', 1.02, cover)
    f['shag'] = shag = g.range(patch, thresh, g.math('ADD', thresh, .02))
    # The outer bark's free edge round a window curls away from the wood.
    f['lip'] = lip = g.math('MULTIPLY', g.range(patch, g.math('SUBTRACT', thresh, .07), thresh), g.math('SUBTRACT', 1., shag))

    # Outer bark: long fibrous strips (cells stretched along the stem)
    # parted by furrows; some strips are lifting, their edges curled out.
    cells = g.vec('ADD', along(.08), g.vec('MULTIPLY', g.noise(along(.05), 9., 3, .55, 'Color'), (.05, .05, 0)))
    edge = g.voronoi(cells, 24, 'DISTANCE_TO_EDGE')
    f['cell'] = cell = g.voronoi(cells, 24, 'F1', 'Color')
    cellv = g.vec('DOT_PRODUCT', cell, (.33, .33, .34))
    f['edge'] = edge
    f['plate'] = plate = g.smooth(edge, .0, .07)
    f['lifting'] = lifting = g.smooth(cellv, .58, .72)
    f['curl'] = curl = g.math('MULTIPLY', lifting, g.math('SUBTRACT', 1., g.smooth(edge, .02, .1)))
    f['gap'] = gap = g.math('SUBTRACT', 1., g.smooth(edge, .0, .015))
    # Fibres: fine vertical ridges over everything, deeper in bundles.
    bundle = g.noise(along(.04), 28, 4, .6, distortion=.3)
    f['fibre'] = fibre = g.math('ADD', g.math('MULTIPLY', g.noise(along(.02), 90, 4, .62), .6),
                                g.math('MULTIPLY', g.math('POWER', g.math('SUBTRACT', 1., g.math('ABSOLUTE', g.math('SUBTRACT', g.math('MULTIPLY', bundle, 2.), 1.))), 2.), .5))
    f['fine'] = g.noise(along(.02), 200, 3, .6)
    deep = g.smooth(girth, .06, .2)
    # Flaky scales in patches, their outlines wandering, not a regular net.
    fco = g.vec('ADD', along(.45), g.vec('MULTIPLY', g.noise(along(.3), 14., 3, .6, 'Color'), (.03, .03, .03)))
    f['flake_mask'] = flake_mask = g.smooth(g.noise(along(.25), 5., 3, .55), .45, .62)
    f['flake_edge'] = flake_edge = g.math('MULTIPLY', flake_mask, g.math('SUBTRACT', 1., g.smooth(g.voronoi(fco, 48, 'DISTANCE_TO_EDGE'), .0, .05)))
    shag_h = g.math('ADD', .25, g.math('MULTIPLY', plate, g.math('ADD', .2, g.math('MULTIPLY', deep, .15))))
    shag_h = g.math('ADD', shag_h, g.math('MULTIPLY', g.math('SUBTRACT', fibre, .5), .55))
    shag_h = g.math('ADD', shag_h, g.math('MULTIPLY', curl, .55))
    shag_h = g.math('SUBTRACT', shag_h, g.math('MULTIPLY', gap, .2))
    shag_h = g.math('SUBTRACT', shag_h, g.math('MULTIPLY', flake_edge, .18))
    f['shag_h'] = shag_h = g.math('MAXIMUM', shag_h, 0.)

    # Smooth layer: thin sheets peel along irregular contours.
    mot2 = g.noise(along(.35), 10, 3, .55)
    sheet_n = g.noise(along(.45), 4.5, 4, .6, distortion=.4)
    sheet_f = g.math('FRACT', g.math('MULTIPLY', sheet_n, 4.))
    sheet_band = g.math('ABSOLUTE', g.math('SUBTRACT', sheet_f, .5))
    f['sheet_line'] = g.math('MULTIPLY', g.math('SUBTRACT', 1., g.smooth(sheet_band, .0, .03)), g.smooth(mot2, .4, .55))
    f['older'] = g.smooth(sheet_f, .45, .55)
    f['mot2'] = mot2
    f['lines'] = g.noise(along(.03), 140, 2, .5)

    h = g.math('ADD', g.math('MULTIPLY', shag, shag_h), g.math('MULTIPLY', lip, .6))
    h = g.math('ADD', h, g.math('MULTIPLY', f['older'], .04))
    f['h'] = h
    f['amp'] = g.math('MULTIPLY', g.smooth(girth, .01, .12), .022)
    f['along'] = along
    return f


def bark(rough_share, seed_offset, young_tree=False):
    """Brisbane box bark: rough, fibrous, warm grey-brown outer bark that
    persists in long strips on the lower trunk and lifts at the edges, over
    a smooth salmon to pink-orange underbark that clothes the upper trunk
    and the limbs and sheds in thin sheets."""
    g = Graph('Bark')
    f = relief(g, rough_share, seed_offset)
    along, girth, height = f['along'], f['girth'], f['height']
    shag, lip, shag_h, fibre, fine_f = f['shag'], f['lip'], f['shag_h'], f['fibre'], f['fine']
    tone = g.math('ADD', g.math('MULTIPLY', shag_h, .7), g.math('MULTIPLY', fine_f, .3))
    shag_col = g.ramp(tone, [(.1, (.02, .018, .016)), (.3, (.06, .053, .046)), (.5, (.11, .098, .085)),
                             (.68, (.16, .145, .127)), (.85, (.215, .197, .175)), (1., (.28, .26, .235))])
    # Strips differ: some redder where they loosened lately, some paler
    # and weathered.
    cellv = g.math('FRACT', g.math('MULTIPLY', g.vec('DOT_PRODUCT', f['cell'], (.33, .33, .34)), 7.))
    shag_col = g.mix(shag_col, g.mix(shag_col, (1., .8, .66, 1), 1., 'MULTIPLY'), g.math('MULTIPLY', g.smooth(cellv, .6, .8), .6))
    shag_col = g.mix(shag_col, g.mix(shag_col, (1.15, 1.13, 1.1, 1), 1., 'MULTIPLY'), g.math('MULTIPLY', g.smooth(cellv, .3, .05), .7))
    # Flaky scales: small plates across the strips, each a little lighter
    # or darker, their edges dark.
    flake = g.voronoi(along(.45), 48, 'F1', 'Color')
    flake_v = g.vec('DOT_PRODUCT', flake, (.33, .33, .34))
    shag_col = g.mix(shag_col, g.mix(shag_col, (1.35, 1.3, 1.25, 1), 1., 'MULTIPLY'), g.math('MULTIPLY', g.smooth(flake_v, .55, .85), g.math('MULTIPLY', f['flake_mask'], .5)))
    shag_col = g.mix(shag_col, (.02, .017, .014, 1), g.math('MULTIPLY', f['flake_edge'], .55))
    # In the furrow under a lifting strip, fresh orange underbark shows.
    fresh = g.math('MULTIPLY', f['lifting'], g.math('SUBTRACT', 1., g.smooth(f['edge'], .0, .04)))
    shag_col = g.mix(shag_col, (.42, .2, .11, 1), g.math('MULTIPLY', fresh, .35))
    shag_col = g.mix(shag_col, (.04, .03, .024, 1), g.math('MULTIPLY', f['gap'], .3))

    # Smooth layer: salmon, pink-orange and tan in irregular patches where
    # successive sheets came away, with fine fibre lines.
    mot = g.noise(along(.5), 3.0, 5, .62, distortion=.8)
    mot2 = f['mot2']
    smooth_col = g.ramp(g.math('ADD', g.math('MULTIPLY', mot, .75), g.math('MULTIPLY', mot2, .25)), [
        (.3, (.36, .13, .06)), (.42, (.48, .19, .09)), (.52, (.56, .26, .14)),
        (.62, (.58, .32, .2)), (.72, (.5, .33, .23)), (.82, (.4, .29, .22))])
    # Mottling: patches of orange-brown where a sheet came away lately,
    # and older, duller pinkish-tan ones.
    patch = g.noise(along(.6), 1.6, 3, .5, distortion=.6)
    smooth_col = g.mix(smooth_col, g.mix(smooth_col, (.62, .42, .27, 1), 1., 'MULTIPLY'), g.smooth(patch, .53, .66))
    smooth_col = g.mix(smooth_col, g.mix(smooth_col, (1.12, 1., .97, 1), 1., 'MULTIPLY'), g.math('MULTIPLY', g.smooth(patch, .44, .32), .85))
    smooth_col = g.mix(smooth_col, g.mix(smooth_col, (.82, .75, .72, 1), 1., 'MULTIPLY'), g.math('MULTIPLY', f['older'], .25))
    smooth_col = g.mix(smooth_col, (.22, .09, .05, 1), g.math('MULTIPLY', f['sheet_line'], .5))
    grey_patch = g.smooth(g.noise(along(.4), 4.5, 4, .6), .64, .72)
    smooth_col = g.mix(smooth_col, (.3, .26, .21, 1), g.math('MULTIPLY', grey_patch, .35))
    lines = f['lines']
    smooth_col = g.mix(smooth_col, g.mix(smooth_col, (.78, .68, .62, 1), 1., 'MULTIPLY'), g.math('MULTIPLY', lines, .4))
    dots = g.smooth(g.voronoi(along(.6), 60, 'F1'), .06, .02)
    smooth_col = g.mix(smooth_col, (.2, .08, .045, 1), g.math('MULTIPLY', dots, g.math('MULTIPLY', g.smooth(mot2, .55, .65), .5)))
    # On a trunk the underbark is duller and browner than on the limbs,
    # and dullest where the old bark has only just let go.
    dull = g.math('ADD', g.math('MULTIPLY', g.smooth(girth, .05, .14), .45), g.math('MULTIPLY', f['edge_zone'], .45))
    smooth_col = g.mix(smooth_col, g.mix(smooth_col, (.66, .62, .6, 1), 1., 'MULTIPLY'), g.math('MINIMUM', dull, .8))
    smooth_col = g.mix(smooth_col, (.3, .21, .16, 1), g.math('MULTIPLY', g.math('MINIMUM', dull, .8), .35))
    # Thin branches and young stems: browner, finer, little contrast.
    young = g.math('SUBTRACT', 1., g.smooth(girth, .006, .07))
    smooth_col = g.mix(smooth_col, (.22, .15, .11, 1), g.math('MULTIPLY', young, .8))
    if young_tree:
        # A nursery stem: smooth, dark olive-grey with pale lenticels, a
        # little salmon showing where thin flakes came away.
        stem = g.ramp(g.noise(along(.3), 6, 4, .55), [(.35, (.05, .048, .036)), (.65, (.085, .08, .058))])
        # Pale lenticels, short and across the stem.
        lent = g.smooth(g.voronoi(g.vec('MULTIPLY', f['co'], (1, 1, 3.)), 90, 'F1'), .07, .03)
        stem = g.mix(stem, (.2, .18, .14, 1), g.math('MULTIPLY', lent, .8))
        smooth_col = g.mix(stem, smooth_col, g.math('MULTIPLY', g.smooth(mot2, .62, .72), .6))

    col = g.mix(smooth_col, shag_col, shag)
    # The curled free edge of the outer bark: its dark underside.
    col = g.mix(col, (.12, .05, .028, 1), g.math('MULTIPLY', lip, .8))
    dirt = g.math('SUBTRACT', 1., g.smooth(height, .02, .3))
    col = g.mix(col, (.05, .038, .03, 1), g.math('MULTIPLY', dirt, .6))
    g.set('Base Color', col)
    g.set('Roughness', g.math('ADD', .45, g.math('MULTIPLY', shag, .45)))
    g.set('Specular IOR Level', .35)

    # The relief itself is real geometry (see displacement()); the
    # shader adds the fibres between the vertices.
    fine = g.node('ShaderNodeBump')
    g.put(fine.inputs['Strength'], .6)
    g.put(fine.inputs['Distance'], .003)
    g.put(fine.inputs['Height'], g.math('ADD', g.math('MULTIPLY', g.math('ADD', fibre, g.math('MULTIPLY', f['gap'], -.8)), shag),
                                        g.math('MULTIPLY', lines, .3)))
    g.link(fine.outputs[0], g.bsdf.inputs['Normal'])
    return g.m


def displacement(rough_share, seed_offset):
    """Geometry nodes that push the wood's surface out by the bark relief."""
    g = Graph('Bark relief', geometry=True)
    f = relief(g, rough_share, seed_offset)
    off = g.vec('SCALE', g.node('GeometryNodeInputNormal').outputs[0])
    n = off.node
    g.put(n.inputs['Scale'], g.math('MULTIPLY', f['h'], f['amp']))
    sp = g.node('GeometryNodeSetPosition')
    g.link(g.gin.outputs[0], sp.inputs['Geometry'])
    g.link(off, sp.inputs['Offset'])
    g.link(sp.outputs[0], g.gout.inputs[0])
    return g.nt


def twig():
    """Fine twigs, petioles and pedicels: reddish when young, grey-brown older."""
    g = Graph('Twig')
    age = g.attr('age')
    co = g.node('ShaderNodeTexCoord').outputs['Object']
    n = g.noise(co, 180, 3)
    young = g.ramp(n, [(.3, (.16, .05, .025)), (.7, (.3, .13, .05))])
    mid = g.ramp(n, [(.3, (.11, .07, .04)), (.7, (.22, .15, .09))])
    old = g.ramp(n, [(.3, (.12, .1, .085)), (.7, (.24, .2, .16))])
    c = g.mix(young, mid, g.smooth(age, .1, .5))
    c = g.mix(c, old, g.smooth(age, .55, .9))
    # Petioles of fresh leaves are yellow-green.
    g.set('Base Color', c)
    g.set('Roughness', .55)
    return g.m


def foliage():
    """Glossy mid green above, pale and matte beneath, translucent in sun.

    Attributes: UVMap (across, along the blade), age (0 fresh flush, 1
    last year, >1.5 fallen), leafid (random per leaf). Instances add their
    own random value."""
    g = Graph('Leaf')
    uv = g.node('ShaderNodeUVMap', uv_map='UVMap').outputs[0]
    sep = g.node('ShaderNodeSeparateXYZ')
    g.link(uv, sep.inputs[0])
    x = g.math('ABSOLUTE', g.math('MULTIPLY', g.math('SUBTRACT', sep.outputs[0], .5), 2.))
    y = sep.outputs[1]
    age = g.attr('age')
    lid = g.attr('leafid')
    inst = g.node('ShaderNodeObjectInfo').outputs['Random']
    r = g.math('FRACT', g.math('ADD', lid, g.math('MULTIPLY', inst, 7.31)))
    back = g.node('ShaderNodeNewGeometry').outputs['Backfacing']

    midrib = g.math('SUBTRACT', 1., g.smooth(x, .02, .07))
    # Fine pinnate veins at a shallow angle, joined near the margin.
    vein_coord = g.math('SUBTRACT', g.math('MULTIPLY', y, 30.), g.math('MULTIPLY', x, 7.))
    vein = g.math('SUBTRACT', 1., g.smooth(g.math('ABSOLUTE', g.math('SUBTRACT', g.math('FRACT', vein_coord), .5)), .0, .09))
    vein = g.math('MULTIPLY', vein, g.math('SUBTRACT', 1., g.smooth(x, .75, .9)))
    margin_vein = g.math('SUBTRACT', 1., g.smooth(g.math('ABSOLUTE', g.math('SUBTRACT', x, .86)), .0, .03))
    veins = g.math('MAXIMUM', g.math('MULTIPLY', vein, .45), g.math('MULTIPLY', margin_vein, .35))

    # Upper face. Most leaves dark glossy green; a fresh flush lighter and
    # warmer; a few old leaves turning orange and red before they fall.
    tone = g.math('ADD', r, g.math('MULTIPLY', g.noise(g.node('ShaderNodeTexCoord').outputs['Object'], 3, 2), .3))
    green = g.ramp(tone, [(.1, (.03, .078, .02)), (.45, (.048, .112, .026)), (.8, (.07, .148, .036)),
                          (1., (.09, .17, .044))])
    fresh = g.ramp(r, [(.0, (.15, .26, .045)), (.6, (.2, .3, .055)), (1., (.24, .27, .06))])
    up = g.mix(green, fresh, g.math('MULTIPLY', g.math('SUBTRACT', 1., g.smooth(age, .05, .5)), .65))
    senescent = g.math('MULTIPLY', g.smooth(r, .975, .985), g.smooth(age, .5, .7))
    warm = g.ramp(g.math('FRACT', g.math('MULTIPLY', r, 37.)), [(.0, (.5, .1, .02)), (.5, (.6, .26, .03)), (1., (.45, .35, .05))])
    fall = g.math('MAXIMUM', senescent, g.smooth(age, 1.4, 1.5))
    up = g.mix(up, warm, fall)
    litter = g.ramp(g.math('FRACT', g.math('MULTIPLY', r, 13.)), [(0, (.12, .06, .03)), (.4, (.3, .16, .05)),
                                                                   (.7, (.2, .14, .06)), (1., (.4, .12, .04))])
    up = g.mix(up, litter, g.math('MULTIPLY', g.smooth(age, 1.45, 1.55), g.smooth(r, .25, .3)))
    up = g.mix(up, (.2, .24, .07, 1), g.math('MULTIPLY', midrib, .8))
    up = g.mix(up, g.mix(up, (.09, .14, .04, 1), .5), g.math('MULTIPLY', veins, .5))
    # A few dark spots on older leaves.
    spot = g.smooth(g.voronoi(g.node('ShaderNodeTexCoord').outputs['Object'], 140, 'F1'), .05, .0)
    spot = g.math('MULTIPLY', spot, g.math('MULTIPLY', g.smooth(age, .5, .8), g.smooth(g.noise(g.node('ShaderNodeTexCoord').outputs['Object'], 9, 2), .62, .7)))
    up = g.mix(up, (.03, .025, .01, 1), spot)

    # Under face: grey-green, pale midrib.
    under = g.ramp(r, [(0, (.11, .13, .06)), (1, (.14, .155, .075))])
    under = g.mix(under, (.2, .22, .1, 1), g.math('MULTIPLY', midrib, .8))
    under = g.mix(under, warm, g.math('MULTIPLY', fall, .8))
    col = g.mix(up, under, back)
    g.set('Base Color', col)
    g.set('Roughness', g.math('ADD', .22, g.math('MULTIPLY', back, .38)))
    g.set('Specular IOR Level', .5)
    # A waxy cuticle: the upper face throws a clear sheen.
    g.set('Coat Weight', g.math('MULTIPLY', g.math('SUBTRACT', 1., back), .7))
    g.set('Coat Roughness', .07)
    bump = g.node('ShaderNodeBump')
    g.put(bump.inputs['Strength'], .25)
    g.put(bump.inputs['Distance'], .0004)
    g.put(bump.inputs['Height'], g.math('ADD', g.math('MULTIPLY', midrib, -1.), g.math('MULTIPLY', veins, -.5)))
    g.link(bump.outputs[0], g.bsdf.inputs['Normal'])
    g.link(bump.outputs[0], g.bsdf.inputs['Coat Normal'])
    trans = g.node('ShaderNodeBsdfTranslucent')
    tcol = g.mix(col, (.25, .4, .05, 1), .35)
    g.link(tcol, trans.inputs['Color'])
    mixs = g.node('ShaderNodeMixShader')
    g.put(mixs.inputs[0], g.math('ADD', .16, g.math('MULTIPLY', g.math('SUBTRACT', 1., g.smooth(age, .05, .5)), .1)))
    g.link(g.bsdf.outputs[0], mixs.inputs[1])
    g.link(trans.outputs[0], mixs.inputs[2])
    g.link(mixs.outputs[0], g.out.inputs['Surface'])
    return g.m


def capsule():
    """Woody cups: green when young, grey-brown when old; darker valves."""
    g = Graph('Capsule')
    uv = g.node('ShaderNodeUVMap', uv_map='UVMap').outputs[0]
    sep = g.node('ShaderNodeSeparateXYZ')
    g.link(uv, sep.inputs[0])
    along = sep.outputs[1]
    age = g.attr('age')
    co = g.node('ShaderNodeTexCoord').outputs['Object']
    n = g.noise(co, 900, 3)
    green = g.ramp(n, [(.3, (.08, .11, .04)), (.7, (.14, .17, .07))])
    brown = g.ramp(n, [(.3, (.075, .058, .045)), (.7, (.15, .118, .088))])
    c = g.mix(green, brown, g.smooth(age, .2, .45))
    rim = g.smooth(along, .82, .97)
    c = g.mix(c, (.045, .034, .026, 1), g.math('MULTIPLY', rim, .6))
    g.set('Base Color', c)
    g.set('Roughness', .6)
    return g.m


def concrete(hx, hy):
    """Sidewalk concrete; scored joints at the cutout's sides (|x| = hx, then
    every 1.5 m) and along the walk at its back edge (y = -hy) and 3.2 m out."""
    g = Graph('Sidewalk')
    co = g.node('ShaderNodeTexCoord').outputs['Object']
    big = g.noise(co, .35, 5, .6)
    grit = g.noise(co, 220, 2, .5)
    c = g.ramp(g.math('ADD', g.math('MULTIPLY', big, .7), g.math('MULTIPLY', grit, .3)),
               [(.3, (.14, .135, .125)), (.55, (.2, .19, .175)), (.8, (.26, .25, .23))])
    stain = g.smooth(g.noise(co, 1.4, 4, .6), .6, .72)
    c = g.mix(c, (.13, .12, .11, 1), g.math('MULTIPLY', stain, .5))
    sep = g.node('ShaderNodeSeparateXYZ')
    g.link(co, sep.inputs[0])
    x, y = sep.outputs[0], sep.outputs[1]
    ax = g.math('SUBTRACT', g.math('ABSOLUTE', x), hx)
    dx = g.math('MULTIPLY', g.math('ABSOLUTE', g.math('SUBTRACT', g.math('FRACT', g.math('ADD', g.math('DIVIDE', ax, 1.5), .5)), .5)), 1.5)
    dy = g.math('MINIMUM', g.math('ABSOLUTE', g.math('ADD', y, hy)), g.math('ABSOLUTE', g.math('ADD', y, 3.2)))
    d = g.math('MINIMUM', dx, dy)
    joint = g.math('MULTIPLY', g.math('SUBTRACT', 1., g.smooth(d, .002, .006)), g.math('LESS_THAN', y, hy + .15))
    c = g.mix(c, (.06, .055, .05, 1), joint)
    g.set('Base Color', c)
    g.set('Roughness', .88)
    bump = g.node('ShaderNodeBump')
    g.put(bump.inputs['Strength'], .3)
    g.put(bump.inputs['Distance'], .002)
    g.put(bump.inputs['Height'], g.math('SUBTRACT', grit, joint))
    g.link(bump.outputs[0], g.bsdf.inputs['Normal'])
    return g.m


def asphalt():
    g = Graph('Asphalt')
    co = g.node('ShaderNodeTexCoord').outputs['Object']
    grit = g.noise(co, 300, 2, .6)
    patch = g.noise(co, .6, 4)
    c = g.ramp(g.math('ADD', g.math('MULTIPLY', grit, .5), g.math('MULTIPLY', patch, .5)),
               [(.3, (.025, .025, .026)), (.7, (.07, .068, .065))])
    g.set('Base Color', c)
    g.set('Roughness', .92)
    bump = g.node('ShaderNodeBump')
    g.put(bump.inputs['Strength'], .4)
    g.put(bump.inputs['Height'], grit)
    g.link(bump.outputs[0], g.bsdf.inputs['Normal'])
    return g.m


def soil():
    g = Graph('Basin soil')
    co = g.node('ShaderNodeTexCoord').outputs['Object']
    crumbs = g.voronoi(co, 90, 'F1')
    n = g.noise(co, 30, 4)
    c = g.ramp(g.math('ADD', g.math('MULTIPLY', crumbs, .5), g.math('MULTIPLY', n, .5)),
               [(.2, (.012, .009, .007)), (.55, (.04, .028, .02)), (.85, (.08, .06, .045))])
    g.set('Base Color', c)
    g.set('Roughness', .95)
    bump = g.node('ShaderNodeBump')
    g.put(bump.inputs['Strength'], .8)
    g.put(bump.inputs['Height'], crumbs)
    g.link(bump.outputs[0], g.bsdf.inputs['Normal'])
    return g.m


def stake():
    """Peeled lodgepole stakes: pale weathered wood with a fine grain."""
    g = Graph('Stake')
    co = g.node('ShaderNodeTexCoord').outputs['Object']
    grain = g.noise(g.vec('MULTIPLY', co, (40, 40, 1.5)), 3, 4, .6)
    c = g.ramp(grain, [(.3, (.38, .29, .17)), (.7, (.52, .42, .27))])
    weather = g.smooth(g.noise(co, 2, 3), .5, .7)
    c = g.mix(c, (.36, .34, .3, 1), g.math('MULTIPLY', weather, .4))
    g.set('Base Color', c)
    g.set('Roughness', .8)
    return g.m


def rubber():
    g = Graph('Tree tie')
    g.set('Base Color', (.02, .02, .02, 1))
    g.set('Roughness', .55)
    return g.m


def figure():
    g = Graph('Scale figure')
    g.set('Base Color', (.18, .2, .23, 1))
    g.set('Roughness', .7)
    return g.m


def distance():
    """Far ground: a plain, slightly varied surface for the horizon."""
    g = Graph('Distant ground')
    co = g.node('ShaderNodeTexCoord').outputs['Object']
    c = g.ramp(g.noise(co, .05, 4), [(.3, (.09, .085, .08)), (.7, (.13, .12, .11))])
    g.set('Base Color', c)
    g.set('Roughness', .95)
    return g.m
