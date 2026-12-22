"""Procedural materials for the New Zealand Christmas tree and its sidewalk.
All original node networks; no image textures."""
import bpy


class Net:
    """Small helper around one material's node tree."""

    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.nt = self.m.node_tree
        self.out = self.nt.nodes.get('Material Output')
        self.bsdf = self.nt.nodes.get('Principled BSDF')

    def node(self, kind, **inputs):
        n = self.nt.nodes.new('ShaderNode' + kind)
        for k, v in inputs.items():
            self.set(n.inputs[k], v)
        return n

    def set(self, socket, v):
        if hasattr(v, 'is_output'):
            self.nt.links.new(v, socket)
        elif hasattr(v, 'outputs'):
            self.nt.links.new(v.outputs[0], socket)
        else:
            socket.default_value = v

    def attr(self, name, out='Fac'):
        a = self.node('Attribute'); a.attribute_name = name
        return a.outputs[out]

    def math(self, op, a, b=0., clamp=False):
        n = self.node('Math'); n.operation = op; n.use_clamp = clamp
        self.set(n.inputs[0], a); self.set(n.inputs[1], b)
        return n.outputs[0]

    def vmath(self, op, a, b=(0, 0, 0)):
        n = self.node('VectorMath'); n.operation = op
        self.set(n.inputs[0], a); self.set(n.inputs[1], b)
        return n.outputs[0]

    def noise(self, vec, scale, detail=3., rough=.55, out='Fac', dim='3D'):
        n = self.node('TexNoise'); n.noise_dimensions = dim
        self.set(n.inputs['Vector'], vec); self.set(n.inputs['Scale'], scale)
        self.set(n.inputs['Detail'], detail); self.set(n.inputs['Roughness'], rough)
        return n.outputs[out]

    def voronoi(self, vec, scale, feature='F1', out='Distance', rand=1.):
        n = self.node('TexVoronoi'); n.feature = feature
        self.set(n.inputs['Vector'], vec); self.set(n.inputs['Scale'], scale)
        self.set(n.inputs['Randomness'], rand)
        return n.outputs[out]

    def ramp(self, fac, stops):
        n = self.node('ValToRGB'); self.set(n.inputs[0], fac)
        els = n.color_ramp.elements
        for i, (t, c) in enumerate(stops):
            e = els[i] if i < 2 else els.new(t)
            e.position = t
            e.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return n.outputs[0]

    def mix(self, a, b, f, blend='MIX'):
        n = self.node('Mix'); n.data_type = 'RGBA'; n.blend_type = blend
        self.set(n.inputs[0], f); self.set(n.inputs[6], a); self.set(n.inputs[7], b)
        return n.outputs[2]

    def mixf(self, a, b, f):
        n = self.node('Mix'); n.data_type = 'FLOAT'
        self.set(n.inputs[0], f); self.set(n.inputs[2], a); self.set(n.inputs[3], b)
        return n.outputs[0]

    def smooth(self, x, lo, hi):
        n = self.node('MapRange'); n.interpolation_type = 'SMOOTHSTEP'
        self.set(n.inputs[0], x); n.inputs[1].default_value = lo; n.inputs[2].default_value = hi
        return n.outputs[0]

    def bump(self, h, dist, strength=1., normal=None):
        n = self.node('Bump', Height=h, Distance=dist, Strength=strength)
        if normal is not None:
            self.set(n.inputs['Normal'], normal)
        return n.outputs[0]


def bark():
    """Trunk and limbs. 'barkco' is a branch-local cylinder coordinate
    (radius-scaled ring position, arc length along the branch); 'rad' is the
    branch radius. Old wood: thick grey-brown fibrous bark in long, rounded,
    stringy ridges that wander, merge and split around deep furrows; the
    furrows are rusty brown, not black, and where the outer bark has shed in
    strips the rusty inner bark shows. The pattern coarsens as the wood
    thickens. Even a hand-thick stem is already rough: finer fissures in the
    same grey-brown, a little lichen."""
    N = Net('Pohutukawa bark')
    co = N.attr('barkco', 'Vector')
    rad = N.attr('rad')
    old = N.smooth(rad, .012, .055)
    # (barkco is already scaled to the wood's thickness: wider ridges on
    # thicker wood)
    q = co
    warp = N.vmath('MULTIPLY', N.noise(q, 3., 4, .6, 'Color'), (.06, .06, .12))
    q = N.vmath('ADD', q, warp)
    q = N.vmath('ADD', q, N.vmath('MULTIPLY', N.noise(q, 20., 2, .5, 'Color'), (.007, .007, .014)))
    # Two sets of long wandering contour lines, stretched along the branch:
    # together a net of furrows that merge and split around the ridges.
    d1 = N.math('ABSOLUTE', N.math('SUBTRACT', N.noise(N.vmath('MULTIPLY', q, (1., 1., .12)), 15., 4, .55), .5))
    d2 = N.math('ABSOLUTE', N.math('SUBTRACT', N.noise(N.vmath('ADD', N.vmath('MULTIPLY', q, (1., 1., .16)), (7.3, 1.1, 3.)), 21., 3, .55), .5))
    fd = N.math('MINIMUM', d1, N.math('MULTIPLY', d2, 1.35))
    furrow = N.smooth(fd, .0, .05)                  # 0 at a furrow's floor
    ridge = N.math('POWER', N.smooth(fd, .005, .16), .6)    # rounded crowns
    # Stringy fibres along the ridges, and shed strips of outer bark.
    fib = N.noise(N.vmath('MULTIPLY', q, (1., 1., .05)), 110., 3, .6)
    strands = N.smooth(N.math('ABSOLUTE', N.math('SUBTRACT', fib, .5)), .0, .16)
    fine = N.noise(N.vmath('MULTIPLY', q, (1., 1., .1)), 400., 2, .5)
    cork = N.noise(q, 70., 4, .62)
    # (only old trunks and limbs shed strips)
    shed = N.math('MULTIPLY', N.smooth(N.noise(N.vmath('MULTIPLY', q, (1., 1., .3)), 5., 3, .6), .64, .69),
                  N.math('MULTIPLY', N.smooth(fd, .02, .08), N.smooth(rad, .07, .14)))
    # The ridges break across here and there into short fibrous blocks,
    # and their crowns are rough with lifting flakes.
    bn = N.noise(N.vmath('MULTIPLY', q, (.5, .5, 1.)), 15., 3, .55)
    brk = N.smooth(N.math('ABSOLUTE', N.math('SUBTRACT', bn, .5)), .0, .04)
    bmask = N.smooth(N.noise(q, 3.5, 2), .38, .55)
    cross = N.mixf(1., N.mixf(.55, 1., brk), bmask)
    flake = N.smooth(N.noise(q, 45., 3, .6), .5, .7)
    relief = N.math('ADD', N.math('MULTIPLY', N.math('MULTIPLY', ridge, cross), .74),
                    N.math('ADD', N.math('MULTIPLY', strands, N.math('MULTIPLY', ridge, .12)),
                           N.math('ADD', N.math('MULTIPLY', cork, .1),
                                  N.math('MULTIPLY', flake, N.math('MULTIPLY', ridge, .14)))))
    relief = N.math('SUBTRACT', relief, N.math('MULTIPLY', shed, .22))
    # Young wood: the same fissuring, finer and shallower.
    yf = N.math('ABSOLUTE', N.math('SUBTRACT', N.noise(N.vmath('MULTIPLY', q, (1., 1., .15)), 30., 3, .55), .5))
    young_relief = N.math('ADD', N.math('MULTIPLY', N.smooth(yf, .0, .09), .55),
                          N.math('ADD', N.math('MULTIPLY', strands, .25), N.math('MULTIPLY', fine, .15)))
    h = N.mixf(young_relief, relief, old)
    tone = N.math('ADD', N.math('MULTIPLY', N.noise(q, 3., 3, .6), .55),
                  N.math('ADD', N.math('MULTIPLY', strands, .2), N.math('MULTIPLY', cork, .25)))
    # Weathered grey-brown outer bark, a little paler on the crowns.
    outer = N.ramp(tone, [(.25, (.085, .079, .072)), (.45, (.13, .122, .112)),
                          (.65, (.17, .162, .15)), (.85, (.215, .206, .192))])
    outer = N.mix(outer, (.25, .24, .228, 1), N.math('MULTIPLY', N.smooth(ridge, .85, 1.), .4))
    # Furrow walls: dark grey-brown, the shadow does the rest; along part
    # of their length a thin line of rusty inner bark at the bottom.
    inner = N.ramp(N.noise(q, 14., 3), [(.3, (.06, .05, .042)), (.7, (.085, .07, .057))])
    rustl = N.math('MULTIPLY', N.smooth(N.noise(N.vmath('MULTIPLY', q, (1., 1., .2)), 4., 2), .54, .62),
                   N.math('SUBTRACT', 1., N.smooth(fd, .002, .008)))
    floorc = N.mix((.045, .037, .031, 1), inner, N.smooth(fd, .0, .02))
    floorc = N.mix(floorc, (.15, .068, .036, 1), rustl)
    col = N.mix(floorc, outer, N.smooth(fd, .014, .05))
    col = N.mix(N.mix(inner, outer, .45), col, N.smooth(cross, .5, .8))
    col = N.mix(col, (.2, .19, .18, 1), N.math('MULTIPLY', flake, .25))
    # Shed strips: fresh rusty inner bark, fibrous.
    freshc = N.ramp(N.math('ADD', N.math('MULTIPLY', strands, .6), N.math('MULTIPLY', cork, .4)),
                    [(.3, (.13, .068, .042)), (.7, (.19, .1, .062))])
    col = N.mix(col, freshc, shed)
    youngc = N.ramp(N.math('ADD', N.math('MULTIPLY', strands, .5), N.math('MULTIPLY', N.noise(q, 9., 3), .5)),
                    [(.3, (.06, .051, .042)), (.55, (.09, .079, .066)), (.8, (.125, .112, .096))])
    youngc = N.mix((.055, .038, .028, 1), youngc, N.smooth(yf, .0, .06))
    col = N.mix(youngc, col, old)
    obj = N.node('TexCoord').outputs['Object']
    lich = N.math('MULTIPLY', N.smooth(N.noise(obj, 5.5, 6, .7), .62, .7),
                  N.math('SUBTRACT', 1., N.math('MULTIPLY', old, .6)))
    col = N.mix(col, N.ramp(fine, [(.3, (.16, .18, .13)), (.7, (.36, .38, .3))]), lich)
    b = N.bsdf
    N.set(b.inputs['Base Color'], col)
    N.set(b.inputs['Roughness'], .88)
    N.set(b.inputs['Specular IOR Level'], .2)
    N.set(b.inputs['Normal'], N.bump(N.math('ADD', N.math('MULTIPLY', fine, .03), N.math('MULTIPLY', strands, .05)), .004, 1.))
    # Real relief, diced finely by the renderer: about the bark surface, so
    # thin wood keeps its size; furrows a few centimetres deep on old trunks.
    disp = N.node('Displacement', Height=N.math('MULTIPLY', N.math('SUBTRACT', h, .62),
                                                N.math('MULTIPLY', N.mixf(.25, 1., old), N.math('MINIMUM', rad, .25))),
                  Midlevel=0., Scale=.32)
    N.set(N.out.inputs['Displacement'], disp)
    N.m.displacement_method = 'BOTH'
    return N.m


def twig():
    """Young shoots: pale felted grey-brown, rougher than the bark."""
    N = Net('Pohutukawa twig')
    r = N.attr('rad')
    young = N.smooth(r, .0045, .0018)
    obj = N.node('TexCoord').outputs['Object']
    n = N.noise(obj, 80., 3)
    old = N.ramp(n, [(.3, (.07, .05, .036)), (.7, (.16, .12, .09))])
    felt = N.ramp(n, [(.3, (.3, .3, .27)), (.7, (.45, .45, .41))])
    N.set(N.bsdf.inputs['Base Color'], N.mix(old, felt, young))
    N.set(N.bsdf.inputs['Roughness'], .9)
    N.set(N.bsdf.inputs['Sheen Weight'], N.math('MULTIPLY', young, .6))
    return N.m


def leaf():
    """Two-faced leaf: leathery dark green above with a pale midrib, dense
    white felt (tomentum) below. The youngest leaves are felted on both faces,
    which gives the crown its silvery flecks."""
    N = Net('Pohutukawa leaf')
    nt = N.nt
    uv = N.attr('leafuv', 'Vector')
    sep = N.node('SeparateXYZ'); N.set(sep.inputs[0], uv)
    u, v = sep.outputs[0], sep.outputs[1]
    age = N.attr('age')
    lr = N.attr('lrand')
    inst = N.node('ObjectInfo').outputs['Random']
    var = N.math('ADD', N.math('MULTIPLY', inst, .55), N.math('MULTIPLY', lr, .45))
    young = N.smooth(age, .25, .02)
    av = N.math('ABSOLUTE', v)
    midrib = N.math('MULTIPLY', N.smooth(av, .07, .015), N.smooth(u, -.05, .05))
    veins = N.math('MULTIPLY', N.smooth(N.math('ABSOLUTE', N.math('SINE', N.math('ADD', N.math('MULTIPLY', u, 46.), N.math('MULTIPLY', av, -22.)))), .985, 1.), .25)
    # Dark olive above, not the near-black of a laurel.
    topc = N.ramp(var, [(0., (.048, .066, .032)), (.4, (.066, .088, .044)),
                        (.75, (.086, .11, .056)), (1., (.12, .14, .078))])
    topc = N.mix(topc, (.13, .14, .07, 1), N.math('ADD', midrib, veins))
    # Thick white tomentum: near-white with a buff-grey cast.
    feltc = N.ramp(N.noise(N.node('TexCoord').outputs['Object'], 300., 2), [(.3, (.5, .5, .45)), (.75, (.64, .64, .57))])
    # The youngest pair is felted on both faces; on shoots in fresh flush
    # (about two in five) the next pair still is, half worn: the crown's
    # silver-grey cast.
    flush = N.math('MULTIPLY', N.smooth(inst, .42, .38), N.math('MULTIPLY', N.smooth(age, .6, .4), .6))
    topc = N.mix(topc, feltc, N.math('MAXIMUM', N.math('MULTIPLY', young, .85), flush))
    petiole = N.smooth(u, .0, -.03)
    under = N.mix(feltc, (.3, .28, .2, 1), N.math('MULTIPLY', midrib, .5))
    top = N.node('BsdfPrincipled')
    N.set(top.inputs['Base Color'], N.mix(topc, (.12, .1, .06, 1), petiole))
    # Leathery, waxy and semi-matte: the sky's sheen at a glancing angle
    # greys the dark green.
    N.set(top.inputs['Roughness'], N.mixf(N.mixf(.4, .55, var), .8, young))
    N.set(top.inputs['Specular IOR Level'], .5)
    N.set(top.inputs['Sheen Weight'], N.mixf(.12, .55, N.math('MAXIMUM', young, flush)))
    N.set(top.inputs['Sheen Roughness'], .4)
    bot = N.bsdf
    N.set(bot.inputs['Base Color'], under)
    N.set(bot.inputs['Roughness'], .9)
    N.set(bot.inputs['Specular IOR Level'], .12)
    N.set(bot.inputs['Sheen Weight'], .6)
    N.set(bot.inputs['Sheen Roughness'], .45)
    back = N.node('NewGeometry').outputs['Backfacing']
    sides = N.node('MixShader'); N.set(sides.inputs[0], back)
    N.set(sides.inputs[1], top.outputs[0]); N.set(sides.inputs[2], bot.outputs[0])
    trans = N.node('BsdfTranslucent'); N.set(trans.inputs['Color'], N.mix(topc, (.1, .16, .04, 1), .5))
    lit = N.node('MixShader'); N.set(lit.inputs[0], .07)
    N.set(lit.inputs[1], sides.outputs[0]); N.set(lit.inputs[2], trans.outputs[0])
    N.set(N.out.inputs['Surface'], lit.outputs[0])
    return N.m


def flower():
    """Stamen brushes: crimson to scarlet filaments, small yellow-orange
    anthers; the flower cups are felted grey-white. 'st' runs 0..1 along a
    stamen and is -1 on the cup; 'frand' varies the hue per flower."""
    N = Net('Pohutukawa flower')
    st = N.attr('st'); fr = N.attr('frand')
    red = N.ramp(fr, [(0., (.36, .003, .03)), (.6, (.5, .006, .036)), (1., (.6, .015, .04))])
    anther = (.55, .3, .04, 1)
    col = N.mix(red, anther, N.smooth(st, .9, .97))
    cup = N.smooth(st, -.5, -.9)
    col = N.mix(col, (.34, .33, .28, 1), cup)
    b = N.bsdf
    N.set(b.inputs['Base Color'], col)
    N.set(b.inputs['Roughness'], .45)
    N.set(b.inputs['Sheen Weight'], N.math('MULTIPLY', cup, .6))
    trans = N.node('BsdfTranslucent'); N.set(trans.inputs['Color'], red)
    mixs = N.node('MixShader'); N.set(mixs.inputs[0], N.mixf(.3, 0., cup))
    N.set(mixs.inputs[1], b.outputs[0]); N.set(mixs.inputs[2], trans.outputs[0])
    N.set(N.out.inputs['Surface'], mixs.outputs[0])
    return N.m


def aerial_root():
    """Aerial roots: fibrous rust-brown, darker and greyer where old;
    the growing tips of about half the strands red."""
    N = Net('Aerial root')
    info = N.node('HairInfo')
    t = info.outputs['Intercept']
    rnd = info.outputs['Random']
    old = N.ramp(rnd, [(0., (.06, .032, .02)), (.5, (.11, .055, .032)), (1., (.16, .075, .042))])
    tip = N.ramp(rnd, [(0., (.2, .055, .035)), (1., (.28, .07, .05))])
    fresh = N.math('MULTIPLY', N.smooth(t, .78, .97), N.smooth(rnd, .5, .3))
    N.set(N.bsdf.inputs['Base Color'], N.mix(old, tip, fresh))
    N.set(N.bsdf.inputs['Roughness'], .7)
    return N.m


def stake():
    """Weathered nursery stake: grey softwood with grain."""
    N = Net('Nursery stake')
    obj = N.node('TexCoord').outputs['Object']
    g = N.noise(N.vmath('MULTIPLY', obj, (6., 6., .3)), 40., 3)
    N.set(N.bsdf.inputs['Base Color'], N.ramp(g, [(.3, (.1, .07, .045)), (.7, (.2, .15, .1))]))
    N.set(N.bsdf.inputs['Roughness'], .85)
    return N.m


def strap():
    """Black rubber tree tie."""
    N = Net('Nursery strap')
    N.set(N.bsdf.inputs['Base Color'], (.02, .02, .02, 1))
    N.set(N.bsdf.inputs['Roughness'], .6)
    return N.m


def concrete():
    N = Net('Sidewalk concrete')
    obj = N.node('TexCoord').outputs['Object']
    sep = N.node('SeparateXYZ'); N.set(sep.inputs[0], obj)
    # Scored panels every 1.5 m along the curb.
    gx = N.math('ABSOLUTE', N.math('SUBTRACT', N.math('FRACT', N.math('DIVIDE', sep.outputs[0], 1.5)), .5))
    gy = N.math('ABSOLUTE', N.math('SUBTRACT', N.math('FRACT', N.math('DIVIDE', N.math('ADD', sep.outputs[1], 1.25), 1.5)), .5))
    joint = N.math('MAXIMUM', N.smooth(gx, .494, .4985), N.smooth(gy, .494, .4985))
    stain = N.noise(obj, .8, 6, .6)
    grit = N.noise(obj, 160., 3)
    col = N.ramp(N.math('ADD', N.math('MULTIPLY', stain, .7), N.math('MULTIPLY', grit, .3)),
                 [(.3, (.2, .19, .175)), (.55, (.33, .32, .3)), (.8, (.42, .41, .385))])
    col = N.mix(col, (.08, .075, .07, 1), N.math('MULTIPLY', joint, .8))
    N.set(N.bsdf.inputs['Base Color'], col)
    N.set(N.bsdf.inputs['Roughness'], .9)
    N.set(N.bsdf.inputs['Normal'], N.bump(N.math('ADD', N.math('MULTIPLY', grit, .3), N.math('MULTIPLY', joint, -1.)), .004))
    return N.m


def asphalt():
    N = Net('Asphalt')
    obj = N.node('TexCoord').outputs['Object']
    g = N.noise(obj, 220., 3)
    s = N.noise(obj, 1.2, 5)
    N.set(N.bsdf.inputs['Base Color'], N.ramp(N.math('ADD', N.math('MULTIPLY', g, .5), N.math('MULTIPLY', s, .5)),
                                               [(.3, (.025, .025, .026)), (.7, (.075, .073, .07))]))
    N.set(N.bsdf.inputs['Roughness'], .85)
    N.set(N.bsdf.inputs['Normal'], N.bump(g, .003))
    return N.m


def lawn():
    """A dry San Francisco front lawn behind the sidewalk."""
    N = Net('Lawn')
    obj = N.node('TexCoord').outputs['Object']
    a = N.noise(obj, .6, 5); b = N.noise(obj, 140., 3)
    N.set(N.bsdf.inputs['Base Color'], N.ramp(N.math('ADD', N.math('MULTIPLY', a, .6), N.math('MULTIPLY', b, .4)),
                                               [(.3, (.035, .05, .015)), (.55, (.07, .085, .025)), (.75, (.13, .12, .05))]))
    N.set(N.bsdf.inputs['Roughness'], .95)
    N.set(N.bsdf.inputs['Normal'], N.bump(b, .01))
    return N.m


def soil():
    N = Net('Tree well soil')
    obj = N.node('TexCoord').outputs['Object']
    a = N.noise(obj, 3., 6); b = N.noise(obj, 90., 3)
    N.set(N.bsdf.inputs['Base Color'], N.ramp(N.math('ADD', N.math('MULTIPLY', a, .5), N.math('MULTIPLY', b, .5)),
                                               [(.3, (.025, .016, .01)), (.7, (.1, .07, .045))]))
    N.set(N.bsdf.inputs['Roughness'], .95)
    N.set(N.bsdf.inputs['Normal'], N.bump(b, .01))
    return N.m


def litter():
    """Fallen pohutukawa leaves: brown, tan and the odd faded red."""
    N = Net('Leaf litter')
    r = N.node('ObjectInfo').outputs['Random']
    lr = N.attr('lrand')
    c = N.ramp(N.math('ADD', N.math('MULTIPLY', lr, .7), N.math('MULTIPLY', r, .3)),
               [(0., (.06, .035, .018)), (.5, (.16, .1, .05)), (.85, (.24, .17, .1)), (1., (.3, .09, .05))])
    N.set(N.bsdf.inputs['Base Color'], c)
    N.set(N.bsdf.inputs['Roughness'], .8)
    return N.m


def figure():
    N = Net('Scale figure')
    N.set(N.bsdf.inputs['Base Color'], (.32, .3, .28, 1))
    N.set(N.bsdf.inputs['Roughness'], .7)
    return N.m
