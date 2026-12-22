"""Procedural materials for the blackwood acacia. All original node graphs.

Bark reads the wood mesh's attributes: `bark`, a seamless coordinate in
metres (around the stem and along it), `girth`, the local radius, and
`cut`, 1 on pruning cut faces. Thin wood is smooth grey-brown; past about
8 cm radius it breaks into long interlacing fissures between scaly, flaking
ridges with grey weathered tops and lichen.

Phyllodes read `age`, `shade` and the `vein` UV map. Lines of constant
cross-blade coordinate converge at base and tip, which gives the parallel
veins of a phyllode for free.
"""
import bpy

nt = None
bsdf = None


def new(name):
    global nt, bsdf
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Specular IOR Level'].default_value = .3
    return m


def node(kind, **props):
    n = nt.nodes.new(kind)
    for k, v in props.items():
        setattr(n, k, v)
    return n


def put(sock, v):
    if hasattr(v, 'is_output'):
        nt.links.new(v, sock)
    elif isinstance(v, (tuple, list)) and len(v) == 3 and sock.type == 'RGBA':
        sock.default_value = (*v, 1)
    else:
        sock.default_value = v


def attr(name, out='Fac'):
    return node('ShaderNodeAttribute', attribute_name=name).outputs[out]


def math(op, a, b=0., clamp=False):
    n = node('ShaderNodeMath', operation=op, use_clamp=clamp)
    put(n.inputs[0], a)
    put(n.inputs[1], b)
    return n.outputs[0]


def vmath(op, a, b):
    n = node('ShaderNodeVectorMath', operation=op)
    put(n.inputs[0], a)
    put(n.inputs[1], b)
    return n.outputs[0]


def noise(vec, scale, detail=3., rough=.55, out='Fac', dims='3D'):
    n = node('ShaderNodeTexNoise', noise_dimensions=dims)
    put(n.inputs['Vector'], vec)
    put(n.inputs['Scale'], scale)
    put(n.inputs['Detail'], detail)
    put(n.inputs['Roughness'], rough)
    return n.outputs[out]


def voronoi(vec, scale, feature='F1', out='Distance', rand=1.):
    n = node('ShaderNodeTexVoronoi', feature=feature, voronoi_dimensions='3D')
    put(n.inputs['Vector'], vec)
    put(n.inputs['Scale'], scale)
    put(n.inputs['Randomness'], rand)
    return n.outputs[out]


def ramp(fac, stops):
    n = node('ShaderNodeValToRGB')
    put(n.inputs[0], fac)
    el = n.color_ramp.elements
    for i, (pos, col) in enumerate(stops):
        e = el[i] if i < 2 else el.new(pos)
        e.position = pos
        e.color = (*col, 1) if isinstance(col, tuple) else (col, col, col, 1)
    return n.outputs[0]


def mix(a, b, fac, blend='MIX'):
    n = node('ShaderNodeMix', data_type='RGBA', blend_type=blend)
    put(n.inputs[0], fac)
    put(n.inputs[6], a)
    put(n.inputs[7], b)
    return n.outputs[2]


def smooth(x, lo, hi):
    n = node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
    put(n.inputs['Value'], x)
    put(n.inputs['From Min'], lo)
    put(n.inputs['From Max'], hi)
    return n.outputs['Result']


def scale3(vec, s):
    return vmath('MULTIPLY', vec, s)


def bump(height, distance, strength=1.):
    n = node('ShaderNodeBump')
    put(n.inputs['Height'], height)
    put(n.inputs['Distance'], distance)
    put(n.inputs['Strength'], strength)
    put(bsdf.inputs['Normal'], n.outputs[0])


def bark():
    m = new('Blackwood bark')
    m.displacement_method = 'BOTH'
    q = attr('bark', 'Vector')
    girth = attr('girth')
    cut = attr('cut')
    # Bark age follows girth: smooth on a sapling, shallow fissures on a
    # young stem, deep furrows between hard blocky plates on an old trunk.
    age = smooth(girth, .035, .26)
    q = vmath('ADD', q, scale3(noise(q, 1.3, 3, .5, 'Color'), (.05, .05, .16)))
    # Longitudinal fissures: level lines of stretched noise, a few cm apart,
    # widening with age.
    # Long, deep, interlacing furrows dominate; they widen with age.
    # Narrow floors and steep walls: the ridge tops stay broad and flat.
    width = math('ADD', .02, math('MULTIPLY', age, .06))
    n1 = noise(scale3(q, (1., 1., .09)), 10., 3, .55)
    a1 = math('ABSOLUTE', math('SUBTRACT', n1, .5))
    fiss = smooth(a1, math('MULTIPLY', width, .25), width)
    n2 = noise(scale3(vmath('ADD', q, (4.1, 2.3, 8.9)), (1., 1., .12)), 16., 2, .5)
    fiss2 = smooth(math('ABSOLUTE', math('SUBTRACT', n2, .5)), math('MULTIPLY', width, .15), math('MULTIPLY', width, .6))
    # A second, offset layer fills the broad ridges, so no plate runs on
    # unbroken for a hand's width.
    fiss = math('MINIMUM', fiss, math('ADD', math('MULTIPLY', fiss2, .85), .15))
    # Only short, shallow cross-breaks: cells drawn out four times along the
    # stem, cut part-way into the ridges on old wood.
    cq = scale3(q, (1., 1., .25))
    edge = voronoi(cq, 9., 'DISTANCE_TO_EDGE')
    cell = voronoi(cq, 9., 'F1', 'Color')
    tone = node('ShaderNodeSeparateColor')
    put(tone.inputs[0], cell)
    cellrand = tone.outputs[0]
    ragged = noise(scale3(q, (1., 1., .5)), 45., 4, .65)
    cross = smooth(math('ADD', edge, math('MULTIPLY', math('SUBTRACT', ragged, .5), .03)), 0.,
                   math('ADD', .006, math('MULTIPLY', age, .012)))
    cross = math('ADD', math('MULTIPLY', cross, math('MULTIPLY', age, .65)), math('SUBTRACT', 1, math('MULTIPLY', age, .65)))
    plate = math('MINIMUM', math('POWER', fiss, .55), cross)
    # Plates sit at slightly different heights and their faces are rough.
    flake = noise(scale3(q, (1., 1., .6)), 70., 5, .7)
    # Scaly ridges: flakes lift and peel on old plates.
    scale_f = smooth(noise(scale3(q, (1., 1., .35)), 28., 3, .6), .45, .62)
    h = math('ADD', math('MULTIPLY', plate, math('ADD', .72, math('MULTIPLY', cellrand, .28))),
             math('MULTIPLY', math('SUBTRACT', math('ADD', flake, math('MULTIPLY', scale_f, math('MULTIPLY', age, .8))), .6),
                  math('MULTIPLY', plate, .3)))
    depth = math('MULTIPLY', math('ADD', .18, math('MULTIPLY', age, .82)), math('SUBTRACT', 1, cut))
    # Thin wood gets no displacement: centimetres of relief would crumple a
    # twig a few millimetres thick into a black tangle.
    depth = math('MULTIPLY', depth, smooth(girth, .012, .06))
    # Hard, rough plate faces: fine grit and chips over the relief.
    grit = noise(scale3(q, (1., 1., .5)), 260., 3, .7)
    bump(math('ADD', h, math('MULTIPLY', math('SUBTRACT', grit, .5), math('MULTIPLY', plate, .25))), .004, .85)
    disp = node('ShaderNodeDisplacement')
    # Relief about the ridge level, faded to nothing on thin wood (a
    # midlevel offset would shrink every twig by the same centimetres).
    put(disp.inputs['Height'], math('MULTIPLY', math('SUBTRACT', h, .6), depth))
    put(disp.inputs['Midlevel'], 0.)
    put(disp.inputs['Scale'], .03)
    nt.links.new(disp.outputs[0], nt.nodes['Material Output'].inputs['Displacement'])

    # Colour: grey with a trace of brown; furrow floors a darker grey-brown;
    # plate faces a little paler and cooler where weathered.
    top = ramp(math('ADD', math('MULTIPLY', cellrand, .6), math('MULTIPLY', flake, .5)),
               [(.2, (.165, .155, .136)), (.55, (.22, .207, .182)), (.9, (.29, .274, .24))])
    floor = (.065, .056, .045)
    old = mix(floor, top, smooth(h, .1, .55))
    young = ramp(noise(scale3(q, (1., 1., .1)), 60., 3, .5),
                 [(.3, (.12, .112, .1)), (.7, (.16, .15, .134))])
    col = mix(young, old, age)
    twig = (.13, .12, .1)
    col = mix(twig, col, smooth(girth, .005, .018))
    # Lichen: sparse pale grey-green crusts on plate faces, more on old wood.
    lq = vmath('ADD', q, (13.1, 7.7, 3.3))
    lich = smooth(noise(lq, 6.5, 6, .72), .63, .67)
    lich = math('MULTIPLY', lich, math('MULTIPLY', smooth(h, .3, .7), math('ADD', .3, math('MULTIPLY', age, .7))))
    col = mix(col, ramp(noise(lq, 60., 2), [(.3, (.16, .17, .145)), (.7, (.26, .27, .23))]), math('MULTIPLY', lich, .8))
    algae = smooth(noise(vmath('ADD', q, (3.3, 1.1, 9.)), 1.6, 3), .58, .7)
    col = mix(col, mix(col, (.045, .06, .028), .5), math('MULTIPLY', algae, math('SUBTRACT', 1, plate)))
    # Pruning cuts: grey checked end grain inside a smooth woundwood roll.
    endgrain = ramp(noise(attr('bark', 'Vector'), 40., 3), [(.3, (.16, .14, .115)), (.7, (.26, .235, .2))])
    col = mix(col, endgrain, smooth(cut, .7, .95))
    put(bsdf.inputs['Base Color'], col)
    put(bsdf.inputs['Roughness'], .97)
    put(bsdf.inputs['Specular IOR Level'], .08)
    return m


def phyllode(dry=False):
    m = new('Dry phyllode' if dry else 'Phyllode')
    uv = node('ShaderNodeUVMap', uv_map='vein').outputs[0]
    sep = node('ShaderNodeSeparateXYZ')
    put(sep.inputs[0], uv)
    u, v = sep.outputs[0], sep.outputs[1]
    # Parallel veins: the midrib, two laterals and the pale margins.
    phase = math('MULTIPLY', math('SUBTRACT', v, .5), 12.566)
    veins = math('POWER', math('ABSOLUTE', math('COSINE', phase)), 26.)
    fine = math('POWER', math('ABSOLUTE', math('COSINE', math('MULTIPLY', phase, 3.))), 14.)
    margin = smooth(math('ABSOLUTE', math('SUBTRACT', v, .5)), .43, .5)
    age = attr('age')
    shade = attr('shade')
    rnd = node('ShaderNodeObjectInfo').outputs['Random']
    tone = math('ADD', math('MULTIPLY', shade, .55), math('MULTIPLY', rnd, .45))
    if dry:
        base = ramp(tone, [(0, (.16, .1, .045)), (.5, (.24, .16, .075)), (1, (.32, .25, .14))])
    else:
        # Dull, dark grey-olive green; young blades a fresher green. These
        # are albedos: the game model bakes them unlit (the exporter keeps
        # each shader's Base Color) and lights them itself, so they are set
        # against the other studies' exported atlases, not by eye through
        # a view transform.
        base = ramp(tone, [(0, (.042, .058, .028)), (.35, (.05, .068, .033)), (.7, (.058, .078, .039)),
                           (1, (.07, .091, .047))])
        young = ramp(tone, [(0, (.039, .058, .014)), (1, (.066, .082, .028))])
        base = mix(young, base, smooth(age, .1, .9))
    blotch = noise(uv, 9., 3, .6, dims='2D')
    col = mix(base, mix(base, base, .5, 'MULTIPLY'), math('MULTIPLY', smooth(blotch, .55, .8), .35))
    lit = math('ADD', math('MULTIPLY', veins, .22), math('MULTIPLY', fine, .06))
    col = mix(col, mix(col, (.044, .06, .022) if not dry else (.4, .32, .2), .5), math('ADD', lit, math('MULTIPLY', margin, .3)))
    put(bsdf.inputs['Base Color'], col)
    # A leathery blade: soft grey highlights that lift the crown's tone.
    put(bsdf.inputs['Roughness'], .42 if not dry else .8)
    put(bsdf.inputs['Specular IOR Level'], .4 if not dry else .3)
    if not dry:
        put(bsdf.inputs['Sheen Weight'], .08)
        put(bsdf.inputs['Sheen Tint'], (.78, .82, .7))
    bump(math('ADD', veins, math('MULTIPLY', fine, .3)), .0004, .5)
    trans = node('ShaderNodeBsdfTranslucent')
    put(trans.inputs['Color'], mix(col, (.24, .3, .13), .35))
    mx = node('ShaderNodeMixShader')
    put(mx.inputs[0], .0 if dry else .32)
    nt.links.new(bsdf.outputs[0], mx.inputs[1])
    nt.links.new(trans.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], nt.nodes['Material Output'].inputs['Surface'])
    return m


def twig():
    m = new('Green twig')
    co = node('ShaderNodeTexCoord').outputs['Object']
    c = noise(co, 300., 2)
    age = attr('age')
    col = ramp(c, [(.3, (.06, .055, .03)), (.7, (.11, .095, .055))])
    col = mix(mix(col, (.1, .13, .04), .5), col, age)
    put(bsdf.inputs['Base Color'], col)
    put(bsdf.inputs['Roughness'], .7)
    return m


def pod():
    m = new('Seed pod')
    age = attr('shade')
    # Ripe pods are brown; drier ones fade toward grey-brown.
    col = ramp(age, [(0, (.11, .07, .04)), (.5, (.19, .125, .075)), (1, (.28, .2, .13))])
    sep = node('ShaderNodeSeparateXYZ')
    put(sep.inputs[0], node('ShaderNodeUVMap', uv_map='vein').outputs[0])
    seam = smooth(math('ABSOLUTE', math('SUBTRACT', sep.outputs[1], .5)), .38, .5)
    col = mix(col, (.05, .03, .02), seam)
    put(bsdf.inputs['Base Color'], col)
    put(bsdf.inputs['Roughness'], .55)
    return m


def seed():
    """Glossy black seeds."""
    return plain('Seed', (.012, .011, .01), .3)


def funicle():
    """The folded seed stalk: pink to red."""
    return plain('Funicle', (.55, .07, .07), .5)


def plain(name, color, rough=.8):
    m = new(name)
    put(bsdf.inputs['Base Color'], color)
    put(bsdf.inputs['Roughness'], rough)
    return m


def concrete():
    m = new('Sidewalk')
    co = node('ShaderNodeTexCoord').outputs['Object']
    big = noise(co, .6, 4, .6)
    grit = noise(co, 180., 2, .5)
    stain = smooth(noise(vmath('ADD', co, (5, 2, 0)), 1.3, 5, .65), .55, .75)
    col = ramp(math('ADD', math('MULTIPLY', big, .7), math('MULTIPLY', grit, .3)),
               [(.3, (.19, .185, .17)), (.7, (.3, .29, .27))])
    col = mix(col, (.12, .115, .1), math('MULTIPLY', stain, .5))
    # Score lines every 1.2 m along the sidewalk.
    sep = node('ShaderNodeSeparateXYZ')
    put(sep.inputs[0], co)
    line = smooth(math('ABSOLUTE', math('SUBTRACT', math('FRACT', math('DIVIDE', sep.outputs[0], 1.2)), .5)), .493, .497)
    col = mix(col, (.07, .065, .06), line)
    bump(math('ADD', grit, math('MULTIPLY', line, -1.)), .002, .4)
    put(bsdf.inputs['Base Color'], col)
    put(bsdf.inputs['Roughness'], .92)
    return m


def asphalt():
    m = new('Asphalt')
    co = node('ShaderNodeTexCoord').outputs['Object']
    g = noise(co, 260., 2, .5)
    w = noise(co, .8, 4, .6)
    col = ramp(math('ADD', math('MULTIPLY', g, .5), math('MULTIPLY', w, .5)), [(.3, (.035, .035, .036)), (.7, (.075, .073, .07))])
    bump(g, .002, .5)
    put(bsdf.inputs['Base Color'], col)
    put(bsdf.inputs['Roughness'], .9)
    return m


def soil():
    m = new('Tree-well soil')
    co = node('ShaderNodeTexCoord').outputs['Object']
    g = noise(co, 90., 4, .7)
    col = ramp(g, [(.3, (.025, .018, .013)), (.7, (.075, .055, .04))])
    bump(g, .006, .8)
    put(bsdf.inputs['Base Color'], col)
    put(bsdf.inputs['Roughness'], .95)
    return m
