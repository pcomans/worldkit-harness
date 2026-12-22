"""Procedural materials for Victorian box and its sidewalk. No image textures.

Bark reads the per-vertex attribute `bark`: the vertex offset from its
branch axis in a transported frame (x, y) and the path length from the
stem base (z), in metres. Noise in that space follows each limb without a
seam, and scaling x, y against z stretches features around the limb (the
horizontal lenticels) or along it (the shallow fissures at an old base).
"""
import bpy


class Graph:
    """Small helper around a material node tree."""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.nt = self.mat.node_tree
        self.bsdf = self.nt.nodes.get('Principled BSDF')
        self.out = self.nt.nodes.get('Material Output')

    def node(self, kind, **inputs):
        n = self.nt.nodes.new(kind if kind.startswith(('ShaderNode', 'Node')) else 'ShaderNode' + kind)
        for k, v in inputs.items():
            self.set(n.inputs[k], v)
        return n

    def set(self, socket, value):
        if hasattr(value, 'is_output') or isinstance(value, bpy.types.NodeSocket):
            self.nt.links.new(value, socket)
        elif hasattr(value, 'outputs'):
            self.nt.links.new(value.outputs[0], socket)
        elif isinstance(value, tuple) and len(value) == 3 and len(socket.default_value) == 4:
            socket.default_value = (*value, 1.)
        else:
            socket.default_value = value

    def attr(self, name, out='Fac'):
        n = self.node('Attribute')
        n.attribute_name = name
        return n.outputs[out]

    def math(self, op, a, b=0., clamp=False):
        n = self.node('Math')
        n.operation = op
        n.use_clamp = clamp
        self.set(n.inputs[0], a)
        self.set(n.inputs[1], b)
        return n.outputs[0]

    def vec(self, op, a, b=(0, 0, 0)):
        n = self.node('VectorMath')
        n.operation = op
        self.set(n.inputs[0], a)
        self.set(n.inputs[1], b)
        return n.outputs[1] if op in ('DOT_PRODUCT', 'LENGTH', 'DISTANCE') else n.outputs[0]

    def noise(self, vector, scale, detail=4., rough=.55, out='Fac', dims='3D', w=0.):
        n = self.node('TexNoise')
        n.noise_dimensions = dims
        self.set(n.inputs['Vector'], vector)
        self.set(n.inputs['Scale'], scale)
        self.set(n.inputs['Detail'], detail)
        self.set(n.inputs['Roughness'], rough)
        if dims == '4D':
            self.set(n.inputs['W'], w)
        return n.outputs[out]

    def voronoi(self, vector, scale, feature='F1', out='Distance', rand=1.):
        n = self.node('TexVoronoi')
        n.feature = feature
        self.set(n.inputs['Vector'], vector)
        self.set(n.inputs['Scale'], scale)
        if 'Randomness' in n.inputs:
            self.set(n.inputs['Randomness'], rand)
        return n.outputs[out]

    def ramp(self, fac, stops, interp='LINEAR'):
        n = self.node('ValToRGB')
        n.color_ramp.interpolation = interp
        self.set(n.inputs[0], fac)
        els = n.color_ramp.elements
        for i, (pos, col) in enumerate(stops):
            e = els[i] if i < 2 else els.new(pos)
            e.position = pos
            e.color = (*col, 1) if isinstance(col, tuple) else (col, col, col, 1)
        return n.outputs[0]

    def mix(self, a, b, fac, blend='MIX'):
        n = self.node('Mix')
        n.data_type = 'RGBA'
        n.blend_type = blend
        self.set(n.inputs[0], fac)
        self.set(n.inputs[6], a)
        self.set(n.inputs[7], b)
        return n.outputs[2]

    def mixf(self, a, b, fac):
        n = self.node('Mix')
        n.data_type = 'FLOAT'
        self.set(n.inputs[0], fac)
        self.set(n.inputs[2], a)
        self.set(n.inputs[3], b)
        return n.outputs[0]

    def smooth(self, x, lo, hi):
        n = self.node('MapRange')
        n.interpolation_type = 'SMOOTHSTEP'
        self.set(n.inputs['Value'], x)
        self.set(n.inputs['From Min'], lo)
        self.set(n.inputs['From Max'], hi)
        return n.outputs[0]

    def xyz(self, v):
        n = self.node('SeparateXYZ')
        self.set(n.inputs[0], v)
        return n.outputs

    def combine(self, x, y, z):
        n = self.node('CombineXYZ')
        for i, c in enumerate((x, y, z)):
            self.set(n.inputs[i], c)
        return n.outputs[0]

    def bump(self, height, strength, distance, normal=None):
        n = self.node('Bump')
        self.set(n.inputs['Height'], height)
        self.set(n.inputs['Strength'], strength)
        self.set(n.inputs['Distance'], distance)
        if normal is not None:
            self.set(n.inputs['Normal'], normal)
        return n.outputs[0]


def bark():
    g = Graph('Victorian box bark')
    q = g.attr('bark', 'Vector')
    radius = g.attr('girth')
    wound = g.attr('wound')
    crotch = g.attr('crotch')
    geo = g.node('NewGeometry')
    z = g.xyz(geo.outputs['Position'])[2]
    nz = g.xyz(geo.outputs['Normal'])
    # Lenticels: short horizontal dashes, a few millimetres tall.
    lq = g.vec('MULTIPLY', q, (.32, .32, 1.))
    lq = g.vec('ADD', lq, g.vec('MULTIPLY', g.noise(q, 9., 2, .5, 'Color'), (.004, .004, .004)))
    cell = g.voronoi(lq, 95., 'F1', 'Distance', .9)
    cellc = g.voronoi(lq, 95., 'F1', 'Color', .9)
    keep = g.smooth(g.xyz(cellc)[0], .45, .55)  # about half the cells hold a lenticel
    dash = g.math('MULTIPLY', g.smooth(cell, .2, .07), keep)
    # Mottled blue-grey skin, darker in streaks running down the stem.
    mott = g.noise(q, 3.2, 6, .58)
    streak = g.noise(g.vec('MULTIPLY', q, (2.2, 2.2, .18)), 4., 4, .6)
    fine = g.noise(q, 420., 3, .5)
    tone = g.mixf(mott, streak, .45)
    tone = g.mixf(tone, fine, .2)
    skin = g.ramp(tone, [(.25, (.09, .094, .097)), (.45, (.18, .186, .19)),
                         (.62, (.27, .275, .277)), (.8, (.37, .372, .365))])
    # Fine crazing: a dense net of short horizontal cracks in the outer bark.
    cq = g.vec('MULTIPLY', q, (.3, .3, 1.))
    cq = g.vec('ADD', cq, g.vec('MULTIPLY', g.noise(q, 30., 2, .5, 'Color'), (.002, .002, .002)))
    craze = g.voronoi(cq, 210., 'DISTANCE_TO_EDGE', 'Distance')
    crazing = g.math('MULTIPLY', g.smooth(craze, .12, .03), g.smooth(g.noise(q, 5., 3), .25, .55))
    crazing = g.math('MULTIPLY', crazing, g.smooth(radius, .012, .03))
    # Old bases: a network of shallow, axial fissures and flaking plates.
    old = g.math('MULTIPLY', g.smooth(radius, .17, .3), g.smooth(z, .9, .1))
    fq = g.vec('MULTIPLY', q, (1., 1., .22))
    fq = g.vec('ADD', fq, g.vec('MULTIPLY', g.noise(q, 6., 3, .5, 'Color'), (.02, .02, .02)))
    crack = g.voronoi(fq, 40., 'DISTANCE_TO_EDGE', 'Distance')
    fissure = g.math('MULTIPLY', g.smooth(crack, .035, .0), old)
    # Sparse vertical scars: thin dark seams a hand or two long, where the
    # outer bark has split as the stem thickened.
    sq = g.vec('MULTIPLY', q, (1., 1., .07))
    sq = g.vec('ADD', sq, g.vec('MULTIPLY', g.noise(q, 4., 3, .5, 'Color'), (.012, .012, .012)))
    seamd = g.voronoi(sq, 14., 'DISTANCE_TO_EDGE', 'Distance')
    scar = g.math('MULTIPLY', g.smooth(seamd, .022, .004), g.smooth(g.noise(g.vec('MULTIPLY', q, (1., 1., .3)), 3., 3), .58, .68))
    scar = g.math('MULTIPLY', scar, g.smooth(radius, .03, .07))
    # Young shoots are olive-green, ageing through brown to grey.
    young = g.ramp(radius, [(.0015, (.07, .075, .025)), (.004, (.09, .068, .035)),
                            (.011, (.14, .12, .095)), (.02, (.2, .19, .17))])
    youth = g.smooth(radius, .022, .009)
    col = g.mix(skin, young, youth)
    col = g.mix(col, (.05, .042, .034), g.math('MULTIPLY', dash, .75))
    col = g.mix(col, (.04, .033, .027), g.math('MULTIPLY', fissure, .5))
    col = g.mix(col, (.045, .047, .047), g.math('MULTIPLY', crazing, .12))
    col = g.mix(col, (.035, .035, .035), g.math('MULTIPLY', scar, .9))
    # Crustose lichen and green algae, mostly on upper and shaded faces.
    lich = g.noise(q, 7.5, 6, .65)
    lmask = g.math('MULTIPLY', g.smooth(lich, .6, .66), g.math('ADD', g.math('MULTIPLY', nz[2], .4), .7))
    lmask = g.math('MULTIPLY', lmask, g.math('SUBTRACT', 1., youth))
    lcol = g.mix((.33, .35, .29), (.5, .5, .45), g.noise(q, 60., 2))
    col = g.mix(col, lcol, g.math('MULTIPLY', lmask, .8, clamp=True))
    algae = g.math('MULTIPLY', g.smooth(nz[1], -.1, .8), g.smooth(g.noise(q, 2.5, 4), .45, .7))
    col = g.mix(col, (.07, .085, .03), g.math('MULTIPLY', algae, .45))
    # Soil splash at the foot.
    col = g.mix(col, (.06, .045, .032), g.math('MULTIPLY', g.smooth(z, .28, .0), .8))
    # Where two limbs press together the bark folds in: a dark seam with a
    # wrinkled collar either side.
    fold = g.math('MULTIPLY', g.smooth(crotch, .35, .85), g.math('ADD', .6, g.math('MULTIPLY', g.noise(q, 40., 3), .6)))
    col = g.mix(col, (.03, .028, .025), g.math('MINIMUM', fold, 1.))
    collar = g.math('MULTIPLY', g.smooth(crotch, .08, .35), g.math('SUBTRACT', 1., g.smooth(crotch, .35, .85)))
    col = g.mix(col, (.1, .1, .095), g.math('MULTIPLY', collar, .35))
    # Pruning cuts: dry grey-brown heartwood ringed by callus.
    wq = g.vec('MULTIPLY', q, (1., 1., 0.))
    rings = g.noise(g.combine(g.vec('LENGTH', wq), 0., 0.), 180., 2, .5)
    heart = g.ramp(rings, [(.3, (.12, .085, .055)), (.7, (.23, .17, .11))])
    col = g.mix(col, heart, g.smooth(wound, .55, .8))
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], g.mixf(.78, .6, youth))
    g.set(g.bsdf.inputs['Specular IOR Level'], .35)
    h = g.math('ADD', g.math('MULTIPLY', dash, .6), g.math('MULTIPLY', fine, .55))
    h = g.math('SUBTRACT', h, g.math('MULTIPLY', fissure, .9))
    h = g.math('SUBTRACT', h, g.math('MULTIPLY', crazing, .12))
    h = g.math('SUBTRACT', h, g.math('MULTIPLY', scar, 1.))
    h = g.math('ADD', h, g.math('MULTIPLY', lmask, .25))
    ripple = g.noise(g.vec('MULTIPLY', q, (1., 1., .35)), 55., 2, .5)
    h = g.math('SUBTRACT', h, g.math('MULTIPLY', fold, 1.2))
    h = g.math('ADD', h, g.math('MULTIPLY', g.math('MULTIPLY', collar, ripple), .8))
    n = g.bump(h, .55, .0025)
    n = g.bump(mott, .25, .012, n)
    g.set(g.bsdf.inputs['Normal'], n)
    return g.mat


def foliage():
    """Leaves, new flush, shoots, capsules and seeds, told apart by `part`."""
    g = Graph('Victorian box foliage')
    uv = g.node('UVMap')
    uv.uv_map = 'UVMap'
    u, v = g.xyz(uv.outputs[0])[:2]
    part = g.attr('part')
    age = g.attr('age')
    shade = g.attr('shade')
    rand = g.attr('rand')
    info = g.node('ObjectInfo')
    irand = info.outputs['Random']
    back = g.node('NewGeometry').outputs['Backfacing']
    av = g.math('ABSOLUTE', v)

    def is_part(k):
        return g.math('MULTIPLY', g.math('GREATER_THAN', part, k - .5), g.math('LESS_THAN', part, k + .5))

    # Leaf colour: each leaf and each tree whorl varies a little; older leaves
    # darken; a few on old whorls yellow before they drop.
    var = g.math('ADD', g.math('MULTIPLY', rand, .6), g.math('MULTIPLY', irand, .4))
    # A bright, slightly yellow mid-green that flashes in sun (SelecTree, Commons).
    top = g.ramp(var, [(0., (.07, .15, .025)), (.35, (.105, .2, .032)), (.7, (.145, .255, .04)),
                       (1., (.195, .31, .052))])
    top = g.mix(top, (.065, .13, .028), g.math('MULTIPLY', g.smooth(age, .4, 2.), .6))
    yellow = g.math('MULTIPLY', g.math('GREATER_THAN', rand, .93), g.smooth(age, 1., 1.6))
    top = g.mix(top, (.42, .3, .035), yellow)
    under = g.mix(top, (.13, .18, .065), .55)
    # Pale midrib, wider at the base; faint pinnate secondaries.
    midrib = g.smooth(av, g.math('ADD', .045, g.math('MULTIPLY', g.math('SUBTRACT', 1., u), .05)), .0)
    sec = g.math('FRACT', g.math('SUBTRACT', g.math('MULTIPLY', u, 13.), g.math('MULTIPLY', av, 2.6)))
    sec = g.math('MULTIPLY', g.smooth(g.math('ABSOLUTE', g.math('SUBTRACT', sec, .5)), .5, .42),
                 g.smooth(av, .85, .4))
    vein = g.math('MAXIMUM', midrib, g.math('MULTIPLY', sec, .35))
    leafc = g.mix(top, under, back)
    leafc = g.mix(leafc, g.mix((.2, .25, .07), (.3, .32, .12), back), g.math('MULTIPLY', vein, .7))
    # Inner leaves of a whorl sit in its own shade.
    leafc = g.mix(leafc, g.mix(leafc, (0, 0, 0), .12), g.math('MULTIPLY', shade, .5))
    flush = g.ramp(rand, [(0, (.17, .26, .03)), (1, (.27, .33, .05))])
    shoot = (.06, .07, .025)
    pericarp = g.mix((.5, .2, .025), (.38, .15, .02), g.noise(g.node('TexCoord').outputs['Object'], 900., 2))
    pericarp = g.mix(pericarp, (.6, .42, .16), back)
    seed = (.11, .012, .006)
    col = leafc
    col = g.mix(col, flush, is_part(1))
    col = g.mix(col, shoot, is_part(3))
    col = g.mix(col, pericarp, g.math('MAXIMUM', is_part(4), is_part(5)))
    col = g.mix(col, seed, is_part(6))
    shed = g.ramp(rand, [(0., (.07, .045, .02)), (.45, (.13, .085, .035)), (.8, (.2, .14, .05)), (1., (.16, .15, .06))])
    col = g.mix(col, g.mix(shed, (.2, .14, .06), back), is_part(7))
    bs = g.bsdf
    g.set(bs.inputs['Base Color'], col)
    rough = g.mixf(.36, .55, back)
    rough = g.mixf(rough, .42, is_part(3))
    rough = g.mixf(rough, .38, is_part(4))
    rough = g.mixf(rough, .12, is_part(6))
    rough = g.mixf(rough, .62, is_part(7))
    g.set(bs.inputs['Roughness'], rough)
    g.set(bs.inputs['Specular IOR Level'], .55)
    # A waxy cuticle on the upper face gives the glossy flashes in sun.
    upper_leaf = g.math('MULTIPLY', g.math('SUBTRACT', 1., back), g.math('ADD', is_part(0), is_part(1)))
    g.set(bs.inputs['Coat Weight'], g.math('MULTIPLY', upper_leaf, .3))
    g.set(bs.inputs['Coat Roughness'], .16)
    g.set(bs.inputs['Coat IOR'], 1.45)
    bump_h = g.math('SUBTRACT', 0., g.math('MULTIPLY', vein, .6))
    g.set(bs.inputs['Normal'], g.bump(bump_h, .25, .0006))
    # Light through the blade: thin leaves glow yellow-green against the sun.
    tr = g.node('BsdfTranslucent')
    g.set(tr.inputs['Color'], g.mix(g.mix(col, (.2, .3, .03), .45), (0, 0, 0), g.math('MULTIPLY', age, .12)))
    leafy = g.math('ADD', is_part(0), is_part(1))
    mixs = g.node('MixShader')
    g.set(mixs.inputs[0], g.math('MULTIPLY', leafy, .4))
    g.set(mixs.inputs[1], bs.outputs[0])
    g.set(mixs.inputs[2], tr.outputs[0])
    g.set(g.out.inputs['Surface'], mixs.outputs[0])
    return g.mat


def concrete():
    g = Graph('Sidewalk concrete')
    p = g.node('TexCoord').outputs['Object']
    x, y, _ = g.xyz(p)
    a = g.noise(p, 1.3, 6, .6)
    b = g.noise(p, 90., 4, .6)
    c = g.mixf(a, b, .4)
    col = g.ramp(c, [(.3, (.2, .195, .18)), (.55, (.3, .29, .27)), (.75, (.36, .35, .33))])
    # Scored joints every 1.5 m along the walk; stains and dark gum spots.
    j = g.math('ABSOLUTE', g.math('SUBTRACT', g.math('FRACT', g.math('DIVIDE', x, 1.5)), .5))
    joint = g.smooth(j, .497, .4995)
    col = g.mix(col, (.06, .055, .05), joint)
    stain = g.smooth(g.noise(p, .35, 3), .55, .7)
    col = g.mix(col, (.13, .12, .1), g.math('MULTIPLY', stain, .5))
    spot = g.smooth(g.voronoi(p, 7., 'F1', 'Distance'), .045, .03)
    col = g.mix(col, (.05, .05, .05), g.math('MULTIPLY', spot, .6))
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .9)
    g.set(g.bsdf.inputs['Normal'], g.bump(g.math('SUBTRACT', b, joint), .3, .002))
    return g.mat


def facade():
    """Painted stucco row-house front: wall, white trim, dark glass, door."""
    g = Graph('Facade')
    p = g.node('TexCoord').outputs['Object']
    kind = g.attr('kind')
    tint = g.attr('tint', 'Vector')
    grain = g.noise(p, 6., 5, .6)
    wall = g.mix(tint, g.vec('MULTIPLY', tint, (.82, .82, .82)), g.math('MULTIPLY', grain, .7))
    dirt = g.smooth(g.math('ADD', g.xyz(p)[2], g.math('MULTIPLY', g.noise(p, 2., 3), .6)), .9, .1)
    wall = g.mix(wall, g.vec('MULTIPLY', tint, (.6, .58, .55)), g.math('MULTIPLY', dirt, .5))
    col = g.mix(wall, (.62, .62, .6), g.smooth(kind, .5, 1.))
    col = g.mix(col, (.018, .022, .026), g.smooth(kind, 1.5, 2.))
    col = g.mix(col, (.55, .55, .53), g.smooth(kind, 2.5, 3.))
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], g.mixf(.85, .08, g.math('MULTIPLY', g.smooth(kind, 1.5, 2.), g.math('SUBTRACT', 1., g.smooth(kind, 2.5, 3.)))))
    g.set(g.bsdf.inputs['Normal'], g.bump(grain, .15, .003))
    return g.mat


def asphalt():
    g = Graph('Asphalt')
    p = g.node('TexCoord').outputs['Object']
    grit = g.voronoi(p, 260., 'F1', 'Distance')
    base = g.noise(p, .8, 5, .6)
    col = g.ramp(g.mixf(base, grit, .5), [(.2, (.025, .025, .026)), (.6, (.06, .058, .056)), (.9, (.1, .098, .093))])
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .85)
    g.set(g.bsdf.inputs['Normal'], g.bump(grit, .4, .002))
    return g.mat


def soil():
    g = Graph('Tree well soil')
    p = g.node('TexCoord').outputs['Object']
    crumb = g.voronoi(p, 140., 'F1', 'Distance')
    n = g.noise(p, 9., 5, .65)
    col = g.ramp(g.mixf(n, crumb, .45), [(.2, (.018, .012, .008)), (.5, (.05, .034, .022)), (.8, (.1, .075, .05))])
    # Old litter: shredded brown leaf fragments.
    litter = g.smooth(g.noise(p, 30., 3), .58, .62)
    col = g.mix(col, (.13, .085, .04), g.math('MULTIPLY', litter, .7))
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .95)
    g.set(g.bsdf.inputs['Normal'], g.bump(g.math('SUBTRACT', 1., crumb), .6, .006))
    return g.mat


def verge():
    """Dry San Francisco yard verge beyond the walk: patchy grass and soil."""
    g = Graph('Verge')
    p = g.node('TexCoord').outputs['Object']
    a = g.noise(p, .6, 5, .6)
    b = g.noise(p, 40., 3, .6)
    col = g.ramp(g.mixf(a, b, .35), [(.3, (.12, .115, .07)), (.55, (.2, .19, .12)), (.8, (.28, .26, .18))])
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .95)
    g.set(g.bsdf.inputs['Normal'], g.bump(b, .4, .01))
    return g.mat


def figure():
    g = Graph('Scale figure')
    g.set(g.bsdf.inputs['Base Color'], (.32, .3, .28))
    g.set(g.bsdf.inputs['Roughness'], .7)
    return g.mat
