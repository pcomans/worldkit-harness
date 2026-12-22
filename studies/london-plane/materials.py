"""Procedural materials for the London plane and its sidewalk.

All colours are linear. No image is read from disk: the only texture is
the leaf vein atlas the generator computes (leaf.py)."""
import bpy


class Graph:
    def __init__(self, name):
        self.material = bpy.data.materials.new(name)
        self.material.use_nodes = True
        self.tree = self.material.node_tree
        self.bsdf = self.tree.nodes.get('Principled BSDF')
        self.output = self.tree.nodes.get('Material Output')
        self.x = -400

    def node(self, kind, **settings):
        n = self.tree.nodes.new(kind if '.' in kind or kind.startswith(('Shader', 'Node')) else 'ShaderNode' + kind)
        n.location = (self.x, 0)
        self.x -= 4
        for key, value in settings.items():
            setattr(n, key, value)
        return n

    def put(self, socket, value):
        if hasattr(value, 'is_output'):
            self.tree.links.new(value, socket)
        else:
            if isinstance(value, tuple) and len(value) == 3 and socket.type == 'RGBA':
                value = (*value, 1.)
            socket.default_value = value

    def set(self, node, key, value):
        self.put(node.inputs[key], value)

    def attr(self, name, kind='GEOMETRY'):
        n = self.node('Attribute', attribute_name=name, attribute_type=kind)
        return n

    def math(self, op, a, b=0., c=None):
        n = self.node('Math', operation=op)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        if c is not None:
            self.put(n.inputs[2], c)
        return n.outputs[0]

    def vec(self, op, a, b=(0., 0., 0.)):
        n = self.node('VectorMath', operation=op)
        self.put(n.inputs[0], a)
        if op == 'SCALE':
            self.put(n.inputs['Scale'], b)
        else:
            self.put(n.inputs[1], b)
        return n.outputs['Value' if op in ('LENGTH', 'DOT_PRODUCT', 'DISTANCE') else 'Vector']

    def mix(self, a, b, f):
        n = self.node('Mix', data_type='RGBA')
        self.put(n.inputs[0], f)
        self.put(n.inputs[6], a)
        self.put(n.inputs[7], b)
        return n.outputs[2]

    def lerp(self, a, b, f):
        n = self.node('Mix', data_type='FLOAT')
        self.put(n.inputs[0], f)
        self.put(n.inputs[2], a)
        self.put(n.inputs[3], b)
        return n.outputs[0]

    def ramp(self, f, stops, interpolation='LINEAR'):
        n = self.node('ValToRGB')
        n.color_ramp.interpolation = interpolation
        self.put(n.inputs[0], f)
        el = n.color_ramp.elements
        for i, (t, c) in enumerate(stops):
            e = el[i] if i < 2 else el.new(t)
            e.position = t
            e.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return n.outputs[0]

    def smooth(self, lo, hi, f):
        n = self.node('MapRange', interpolation_type='SMOOTHSTEP')
        self.put(n.inputs['Value'], f)
        n.inputs['From Min'].default_value = lo
        n.inputs['From Max'].default_value = hi
        return n.outputs[0]

    def noise(self, vector, scale, detail=3., roughness=.55, out='Fac', distortion=0.):
        n = self.node('TexNoise')
        self.put(n.inputs['Vector'], vector)
        self.put(n.inputs['Scale'], scale)
        n.inputs['Detail'].default_value = detail
        n.inputs['Roughness'].default_value = roughness
        n.inputs['Distortion'].default_value = distortion
        return n.outputs[out]

    def voronoi(self, vector, scale, feature='F1', out='Distance', randomness=1.):
        n = self.node('TexVoronoi', feature=feature, voronoi_dimensions='3D')
        self.put(n.inputs['Vector'], vector)
        self.put(n.inputs['Scale'], scale)
        n.inputs['Randomness'].default_value = randomness
        return n.outputs[out]

    def channel(self, color, k):
        n = self.node('SeparateColor')
        self.put(n.inputs[0], color)
        return n.outputs[k]

    def bump(self, height, distance, strength=1., normal=None):
        n = self.node('Bump')
        self.put(n.inputs['Height'], height)
        n.inputs['Distance'].default_value = distance
        n.inputs['Strength'].default_value = strength
        if normal is not None:
            self.put(n.inputs['Normal'], normal)
        return n.outputs[0]

    def surface(self, color, roughness, normal=None, specular=.35):
        self.put(self.bsdf.inputs['Base Color'], color)
        self.put(self.bsdf.inputs['Roughness'], roughness)
        self.bsdf.inputs['Specular IOR Level'].default_value = specular
        if normal is not None:
            self.put(self.bsdf.inputs['Normal'], normal)


def bark():
    """Plane bark: thin plates flake away in rounded jigsaw pieces, leaving
    a camouflage of cream, grey-green, khaki and tan bark of different ages
    under the remaining grey-brown outer plates, whose edges lift and curl
    (true displacement on the trunk and limbs, so they cast their own
    shadow). Old trunks turn rough and scaly from the base up to head
    height, small branches are paler and smoother, twigs olive brown with
    lenticels.
    Driven by per-vertex attributes from the tube builder: barkco (metres
    around and along each branch), girth (radius, m), rough (0..1)."""
    g = Graph('Plane bark')
    co = g.attr('barkco').outputs['Vector']
    girth = g.attr('girth').outputs['Fac']
    rough = g.attr('rough').outputs['Fac']
    # Pieces scale with the branch: a few centimetres on limbs, a hand
    # across on the trunk; elongated a little along the axis.
    size = g.math('MINIMUM', g.math('MAXIMUM', g.math('MULTIPLY_ADD', girth, .2, .035), .045), .085)
    p = g.vec('MULTIPLY', g.vec('SCALE', co, g.math('DIVIDE', 1., size)), (1., 1., .7))
    warp = g.vec('SUBTRACT', g.noise(p, .35, 3., .5, 'Color'), (.5, .5, .5))
    p = g.vec('ADD', p, g.vec('SCALE', warp, 1.6))
    # A touch of cell structure makes the outlines flaky rather than fluid.
    flake = g.voronoi(g.vec('SCALE', p, 2.3), 1.)
    p = g.vec('ADD', p, g.math('MULTIPLY', flake, .35))
    thin = g.math('SUBTRACT', 1., g.smooth(.015, .1, girth))
    broad = g.noise(co, 1.3, 2., .5)

    def layer(offset, scale, cover, sharp=.014):
        n = g.noise(g.vec('ADD', p, offset), scale, 6., .62)
        threshold = g.math('SUBTRACT', 1., cover) if not isinstance(cover, float) else 1. - cover
        # Noise Fac clusters around .5; map coverage to a usable threshold range.
        th = g.math('MULTIPLY_ADD', threshold, .34, .33)
        return n, th, g.smooth(0., sharp, g.math('SUBTRACT', n, th))

    # Creamy olive: fresh cream to pale yellow-olive patches, older khaki,
    # tan and warm lavender grey, under grey-brown outer plates.
    cream = (.43, .4, .3)
    color = g.mix(cream, (.38, .38, .27), g.smooth(.4, .7, g.noise(p, .9, 3.)))
    _, _, m1 = layer((3.1, 7.7, 1.3), .55, .5)
    color = g.mix(color, (.24, .23, .16), m1)
    _, _, m2 = layer((11.4, 2.2, 5.9), .8, g.math('SUBTRACT', .3, g.math('MULTIPLY', thin, .15)))
    color = g.mix(color, (.2, .19, .17), m2)
    _, _, m3 = layer((5.5, 13.3, 9.1), 1.6, .14)
    color = g.mix(color, (.32, .24, .15), m3)
    # Outer plates: more on the trunk and on the shaded, older side.
    outer_cover = g.math('ADD', g.math('MULTIPLY_ADD', broad, .55, .07), g.math('MULTIPLY', rough, .3))
    outer_cover = g.math('SUBTRACT', outer_cover, g.math('MULTIPLY', thin, .45))
    n4, th4, m4 = layer((21.2, 4.4, 2.7), .45, outer_cover, .01)
    plate = g.ramp(g.noise(p, 2.2, 3.), [(.3, (.1, .092, .075)), (.7, (.165, .15, .125))])
    # The plate's edge lifts and curls away from the fresh bark; the fresh
    # bark just outside it lies in its shadow.
    edge = g.math('SUBTRACT', n4, th4)
    lift = g.math('MULTIPLY', m4, g.math('SUBTRACT', 1., g.smooth(.0, .05, edge)))
    under = g.math('MULTIPLY', g.math('SUBTRACT', 1., m4), g.smooth(-.045, 0., edge))
    color = g.mix(color, g.vec('SCALE', color, .72), under)
    color = g.mix(color, plate, m4)
    # Light and shade within each piece; fine speckle and lenticel marks.
    mottle = g.noise(p, 2.6, 4., .6)
    color = g.mix(g.vec('SCALE', color, .75), g.vec('SCALE', color, 1.12), mottle)
    grain = g.noise(p, 9., 4., .7)
    color = g.mix(g.vec('SCALE', color, .86), g.vec('SCALE', color, 1.08), grain)
    speck = g.noise(g.vec('MULTIPLY', co, (1., 1., 3.5)), 70., 2., .5)
    color = g.mix(color, g.vec('SCALE', color, .84), g.smooth(.55, .7, speck))
    # Crustose lichen: pale grey-green rosettes and a few yellow ones,
    # in loose colonies on the older bark of trunk and limbs.
    colony = g.smooth(.56, .66, g.noise(g.vec('ADD', co, (7., 1., 3.)), 1.4, 2., .5))
    old = g.math('MULTIPLY', colony, g.smooth(.03, .08, girth))
    lich = g.noise(g.vec('MULTIPLY', co, (1., 1., .8)), 22., 4., .62)
    grey = g.math('MULTIPLY', old, g.smooth(.6, .635, lich))
    color = g.mix(color, (.32, .32, .26), grey)
    gold = g.math('MULTIPLY', old, g.smooth(.69, .7, g.noise(g.vec('ADD', co, (3., 9., 1.)), 31., 3., .6)))
    color = g.mix(color, (.4, .33, .08), gold)
    # Old, rough base: grey-cream scaly plates between darker fissures.
    q = g.vec('MULTIPLY', co, (15., 15., 4.5))
    q = g.vec('ADD', q, g.vec('SCALE', g.vec('SUBTRACT', g.noise(q, .9, 4., .6, 'Color'), (.5, .5, .5)), 1.8))
    fissure = g.math('SUBTRACT', 1., g.smooth(.01, .09, g.voronoi(q, 1., feature='DISTANCE_TO_EDGE')))
    scale_cell = g.channel(g.voronoi(q, 1., out='Color'), 2)
    scaly = g.ramp(scale_cell, [(0., (.13, .12, .105)), (.5, (.22, .21, .185)), (1., (.34, .32, .28))])
    scaly = g.mix(g.vec('SCALE', scaly, .78), g.vec('SCALE', scaly, 1.18), grain)
    scaly = g.mix(scaly, g.vec('SCALE', scaly, .4), g.math('MULTIPLY', fissure, .85))
    # Rough bark climbs the bole in irregular vertical tongues.
    edge_noise = g.noise(g.vec('MULTIPLY', co, (14., 14., 6.)), 1., 5., .65)
    rough_mask = g.smooth(.45, .5, g.math('ADD', rough, g.math('MULTIPLY_ADD', edge_noise, 1.6, -.8)))
    # A few flakes of the old camouflage still show between the scales.
    color = g.mix(color, scaly, g.math('MULTIPLY', rough_mask, .88))
    # Twigs: olive brown, smooth, with pale lenticels; this year's shoots greener.
    lent = g.math('SUBTRACT', 1., g.smooth(.05, .2, g.voronoi(g.vec('MULTIPLY', co, (260., 260., 110.)), 1.)))
    twig = g.ramp(g.smooth(.002, .01, girth), [(0., (.11, .1, .045)), (.5, (.1, .085, .055)), (1., (.15, .14, .11))])
    twig = g.mix(twig, (.26, .24, .18), g.math('MULTIPLY', lent, .55))
    # Small limbs turn smooth grey olive before the twigs proper.
    limb = g.mix(g.vec('SCALE', color, .85), (.24, .23, .17), .35)
    color = g.mix(color, limb, g.smooth(.045, .018, girth))
    color = g.mix(color, twig, g.smooth(.016, .008, girth))
    # Relief, displaced on the trunk and big limbs: each older layer stands
    # proud of the one below, the outer plates most, their edges curling
    # up; on the rough base, scales between fissures a couple of
    # centimetres deep.
    height = g.math('ADD', g.math('MULTIPLY', m1, .15), g.math('MULTIPLY', m2, .25))
    height = g.math('ADD', height, g.math('MULTIPLY', m4, .7))
    height = g.math('ADD', height, g.math('MULTIPLY', lift, .9))
    height = g.math('ADD', height, g.math('MULTIPLY', mottle, .2))
    height = g.math('ADD', height, g.math('MULTIPLY', grey, .15))
    scales = g.math('ADD', g.math('SUBTRACT', 1., fissure), g.math('MULTIPLY', grain, .25))
    big = g.smooth(.04, .12, girth)
    depth = g.math('MULTIPLY', big, g.lerp(.0045, .016, rough_mask))
    height = g.lerp(height, scales, rough_mask)
    disp = g.node('Displacement')
    g.put(disp.inputs['Height'], height)
    disp.inputs['Midlevel'].default_value = .4
    g.put(disp.inputs['Scale'], depth)
    g.put(g.output.inputs['Displacement'], disp.outputs[0])
    g.material.displacement_method = 'BOTH'
    # Fine grain and speckle below the mesh resolution, as bump only.
    fine = g.math('ADD', g.math('MULTIPLY', grain, .5), g.math('MULTIPLY', speck, .2))
    normal = g.bump(fine, .0015)
    g.surface(color, g.lerp(g.lerp(.62, .82, m4), .9, rough_mask), normal, .3)
    return g.material


def cut_wood():
    """Old pruning cuts: grey weathered wood ringed by a roll of wound wood."""
    g = Graph('Pruning cut')
    r = g.attr('capr').outputs['Fac']
    co = g.attr('barkco').outputs['Vector']
    rings = g.node('TexWave', wave_type='RINGS', rings_direction='SPHERICAL')
    g.put(rings.inputs['Vector'], g.vec('SCALE', g.vec('MULTIPLY', co, (1, 1, 0)), 1.))
    rings.inputs['Scale'].default_value = 60.
    rings.inputs['Distortion'].default_value = 4.
    cracks = g.math('SUBTRACT', 1., g.smooth(0., .03, g.voronoi(g.vec('SCALE', co, 30.), 1., feature='DISTANCE_TO_EDGE')))
    wood = g.ramp(rings.outputs['Fac'], [(0., (.12, .105, .085)), (1., (.22, .2, .17))])
    wood = g.mix(wood, (.04, .035, .03), g.math('MULTIPLY', cracks, .7))
    callus = g.smooth(.72, .95, r)
    color = g.mix(wood, (.16, .16, .12), callus)
    normal = g.bump(g.math('ADD', g.math('MULTIPLY', callus, .8), g.math('MULTIPLY', cracks, -.4)), .006)
    g.surface(color, .88, normal, .2)
    return g.material


def leaf(image):
    """Glossy mid-green above, paler and matte below, light coming through.
    Per instance (from the leaf sites): tint (0..1, the leaf's own shade and
    the occasional yellowing or anthracnose-browned leaf) and light (how far
    out on the crown it sits)."""
    g = Graph('Plane leaf')
    tex = g.node('TexImage', image=image, interpolation='Linear')
    g.put(tex.inputs['Vector'], g.node('UVMap').outputs[0])
    vein = g.channel(tex.outputs['Color'], 0)
    net = g.channel(tex.outputs['Color'], 1)
    margin = g.channel(tex.outputs['Color'], 2)
    tint = g.attr('tint', 'INSTANCER').outputs['Fac']
    light = g.attr('light', 'INSTANCER').outputs['Fac']
    shade = g.math('ADD', g.math('MULTIPLY', tint, .7), g.math('MULTIPLY', light, .45))
    top = g.ramp(shade, [(0., (.035, .075, .016)), (.35, (.056, .118, .022)), (.65, (.085, .165, .03)),
                         (.9, (.12, .215, .038)), (1., (.17, .26, .05))])
    # Some shoots yellower, some bluer green.
    hue = g.math('FRACT', g.math('MULTIPLY', tint, 13.7))
    top = g.mix(top, g.vec('MULTIPLY', top, (1.18, 1.06, .55)), g.math('MULTIPLY', hue, .4))
    top = g.mix(top, g.vec('MULTIPLY', top, (.88, .97, 1.25)), g.math('MULTIPLY', g.math('SUBTRACT', 1., hue), .3))
    top = g.mix(top, (.11, .15, .045), g.math('MULTIPLY', vein, .55))
    top = g.mix(top, g.vec('SCALE', top, 1.25), g.math('MULTIPLY', net, .3))
    # A few leaves with anthracnose: brown blotches spreading from the veins
    # and margins; others yellowing at the edge.
    uvn = g.node('UVMap').outputs[0]
    blot = g.noise(g.vec('ADD', g.vec('SCALE', uvn, 9.), g.math('MULTIPLY', tint, 37.)), 2.5, 3., .6)
    sick = g.smooth(.9, .97, tint)
    brown = g.math('MULTIPLY', sick, g.smooth(.55, .62, g.math('ADD', blot, g.math('MULTIPLY', vein, .25))))
    yellow = g.math('MULTIPLY', g.smooth(.8, .88, tint), g.math('SUBTRACT', 1., g.smooth(0., .5, margin)))
    top = g.mix(top, (.16, .15, .03), g.math('MULTIPLY', yellow, .7))
    top = g.mix(top, (.075, .045, .018), brown)
    below = g.mix(g.vec('SCALE', top, .4), (.12, .16, .075), .65)
    below = g.mix(below, (.2, .22, .12), g.math('MULTIPLY', vein, .7))
    back = g.node('NewGeometry').outputs['Backfacing']
    color = g.mix(top, below, back)
    height = g.math('ADD', g.math('MULTIPLY', vein, -.7), g.math('MULTIPLY', net, -.15))
    height = g.lerp(height, g.math('MULTIPLY', height, -1.4), back)
    normal = g.bump(height, .0006, .7)
    g.surface(color, g.lerp(g.lerp(.42, .55, brown), .65, back), normal, .28)
    g.bsdf.inputs['Sheen Weight'].default_value = 0.
    # A waxy cuticle: the highlight takes some of the leaf's own green
    # instead of turning blades grey against the sky.
    g.put(g.bsdf.inputs['Specular Tint'], g.mix((1., 1., 1., 1.), g.vec('SCALE', top, 4.), .7))
    trans = g.node('BsdfTranslucent')
    g.put(trans.inputs['Color'], g.vec('MULTIPLY', color, (1.25, 1.35, .7)))
    g.put(trans.inputs['Normal'], normal)
    both = g.node('MixShader')
    both.inputs[0].default_value = .28
    g.put(both.inputs[1], g.bsdf.outputs[0])
    g.put(both.inputs[2], trans.outputs[0])
    g.put(g.output.inputs['Surface'], both.outputs[0])
    return g.material


def petiole():
    g = Graph('Petiole')
    tint = g.attr('tint', 'INSTANCER').outputs['Fac']
    color = g.ramp(tint, [(0., (.09, .11, .03)), (.6, (.13, .13, .04)), (1., (.16, .07, .03))])
    g.surface(color, .5, None, .4)
    return g.material


def fruit():
    """Seed balls in early autumn: green going tan, the achene points darker."""
    g = Graph('Seed ball')
    grade = g.attr('achene').outputs['Fac']
    age = g.attr('tint', 'INSTANCER').outputs['Fac']
    base = g.ramp(age, [(0., (.09, .11, .03)), (.6, (.14, .12, .045)), (1., (.16, .11, .05))])
    color = g.mix(base, g.vec('SCALE', base, .45), g.smooth(.5, .85, grade))
    g.surface(color, .75, g.bump(grade, .0015), .25)
    return g.material


def stalk():
    g = Graph('Fruit stalk')
    g.surface((.075, .06, .035), .7, None, .3)
    return g.material


def concrete():
    g = Graph('Sidewalk')
    co = g.node('TexCoord').outputs['Object']
    big = g.noise(co, .6, 4., .6)
    grit = g.noise(co, 140., 2., .6)
    stain = g.noise(co, 3.5, 5., .65)
    color = g.ramp(g.math('ADD', g.math('MULTIPLY', big, .5), g.math('MULTIPLY', stain, .5)),
                   [(.3, (.15, .145, .13)), (.55, (.2, .19, .175)), (.75, (.24, .23, .21))])
    color = g.mix(color, g.vec('SCALE', color, .8), g.smooth(.55, .7, grit))
    # Scored joints every 1.5 m (x and y).
    sep = g.node('SeparateXYZ')
    g.put(sep.inputs[0], co)
    lines = []
    for k in (0, 1):
        m = g.math('PINGPONG', g.math('ADD', sep.outputs[k], .75), .75)
        lines.append(g.math('SUBTRACT', 1., g.smooth(.0, .008, m)))
    joint = g.math('MAXIMUM', *lines)
    color = g.mix(color, (.07, .065, .06), joint)
    g.surface(color, .9, g.bump(g.math('ADD', g.math('MULTIPLY', grit, .3), g.math('MULTIPLY', joint, -1.)), .003), .25)
    return g.material


def asphalt():
    g = Graph('Asphalt')
    co = g.node('TexCoord').outputs['Object']
    grit = g.noise(co, 220., 2., .6)
    patch = g.noise(co, .35, 4., .6)
    color = g.ramp(g.math('ADD', g.math('MULTIPLY', grit, .6), g.math('MULTIPLY', patch, .4)),
                   [(.3, (.028, .027, .026)), (.6, (.05, .048, .045)), (.8, (.09, .085, .08))])
    g.surface(color, .92, g.bump(grit, .002), .2)
    return g.material


def soil():
    """The tree well: dark soil under a mulch of shredded bark and plane leaf litter."""
    g = Graph('Tree well')
    co = g.node('TexCoord').outputs['Object']
    chips = g.voronoi(g.vec('MULTIPLY', co, (1., 1., 1.)), 55., out='Color')
    chip_edge = g.voronoi(co, 55., feature='DISTANCE_TO_EDGE')
    tone = g.channel(chips, 0)
    color = g.ramp(tone, [(0., (.025, .018, .012)), (.5, (.06, .04, .025)), (.85, (.11, .075, .045)), (1., (.16, .12, .07))])
    color = g.mix(color, (.012, .01, .008), g.math('SUBTRACT', 1., g.smooth(0., .12, chip_edge)))
    g.surface(color, .95, g.bump(g.math('MULTIPLY', tone, g.smooth(0., .15, chip_edge)), .006), .2)
    return g.material


def curb():
    g = Graph('Curb')
    co = g.node('TexCoord').outputs['Object']
    n = g.noise(co, 30., 3., .6)
    color = g.ramp(n, [(.3, (.24, .23, .21)), (.7, (.33, .32, .29))])
    g.surface(color, .85, g.bump(n, .002), .25)
    return g.material


def figure():
    g = Graph('Scale figure')
    g.surface((.18, .18, .19), .6, None, .3)
    return g.material
