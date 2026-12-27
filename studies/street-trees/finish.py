"""Procedural colour and relief. Wood coordinates, cuts and age come from
the acacia study's tube builder. UVs on each folded blade follow the midrib."""
import surface as g


def colour(hexcode, factor=1.):
    return tuple(min(1., factor * (x/255)**2.2) for x in bytes.fromhex(hexcode))


def bark(s):
    peeling = s.variant in ('marina_strawberry_tree', 'strawberry_tree', 'chinese_elm',
                            'silver_dollar_gum', 'blue_gum', 'broad_leaved_paperbark', 'trident_maple')
    cherry = s.variant in ('cherry_plum', 'japanese_flowering_cherry')
    ringed = s.habit in ('tuft', 'palm')
    if not (peeling or cherry or ringed):
        mat = g.bark()
        socket = g.bsdf.inputs['Base Color']
        base = socket.links[0].from_socket
        # Retain the age-driven furrows, weathering, lichen and pruning cuts.
        g.put(socket, g.mix(base, colour(s.bark, 3.8), .85, 'MULTIPLY'))
        return mat
    mat = g.new(s.variant + ' bark')
    q = g.attr('bark', 'Vector')
    fine = g.noise(q, 90., 4, .65)
    if ringed or cherry:
        grain = g.noise(g.scale3(q, (1., 1., 9.)), 6., 3)
        if ringed:
            z = g.node('ShaderNodeSeparateXYZ')
            g.put(z.inputs[0], q)
            ring = g.math('SINE', g.math('MULTIPLY', z.outputs[2], 48.))
            flake = g.mix(grain, g.smooth(ring, .62, .97), .6)
        else:
            flake = g.smooth(grain, .58, .73)
    else:
        scale = (1., 1., .18 if s.variant in ('broad_leaved_paperbark', 'blue_gum') else .67)
        grain = g.noise(g.scale3(q, scale), 3.7, 5, .62)
        flake = g.smooth(grain, .48, .50)
    tone = g.mix(fine, flake, .64)
    col = g.ramp(tone, [(.05, colour(s.bark, .56)), (.48, colour(s.bark)),
                        (.91, colour(s.bark, 1.69))])
    if s.variant == 'blue_gum':
        # Old bark persists at the foot. Long strips shed at uneven heights.
        pos = g.node('ShaderNodeSeparateXYZ')
        g.put(pos.inputs[0], g.node('ShaderNodeNewGeometry').outputs['Position'])
        height = g.math('SUBTRACT', pos.outputs[2], g.math('MULTIPLY', grain, 4.5))
        exposed = g.smooth(height, -.6, .55)
        dark = g.ramp(tone, [(.1, colour('40352d')), (.9, colour('90745a'))])
        col = g.mix(dark, col, exposed)
        tone = g.mix(tone, fine, exposed)
    g.put(g.bsdf.inputs['Base Color'], g.mix(col, (.21, .16, .1), g.attr('cut')))
    g.put(g.bsdf.inputs['Roughness'], .79)
    g.bump(tone, .004, .8)
    return mat


def leaves(s):
    mat = g.new(s.variant + ' foliage')
    uv = g.node('ShaderNodeUVMap', uv_map='vein').outputs[0]
    sep = g.node('ShaderNodeSeparateXYZ')
    g.put(sep.inputs[0], uv)
    along, across = sep.outputs[0], sep.outputs[1]
    distance = g.math('ABSOLUTE', g.math('SUBTRACT', across, .5))
    rib = g.math('SUBTRACT', 1., g.smooth(distance, .005, .034))
    phase = g.math('SUBTRACT', along, g.math('MULTIPLY', distance, .32))
    if s.leaf in ('fan', 'pinnate', 'palmate', 'strap'):
        phase = across
    veins = g.smooth(g.math('COSINE', g.math('MULTIPLY', phase, 62.83)), .86, 1.)
    variation = g.math('ADD', g.math('MULTIPLY', g.noise(uv, 10.), .35),
                       g.math('MULTIPLY', g.attr('shade'), .65))
    base = g.ramp(variation, [(0., colour(s.foliage, .52)), (.52, colour(s.foliage)),
                              (1., colour(s.foliage, 1.51))])
    new = (.31, .086, .034) if s.leaf == 'bronze' else colour(s.foliage, 1.6)
    blade = g.mix(new, base, g.smooth(g.attr('age'), .12, .47))
    relief = g.math('ADD', rib, g.math('MULTIPLY', veins, .22))
    col = g.mix(blade, (.38, .34, .12), g.math('MULTIPLY', relief, .31))
    back = g.node('ShaderNodeNewGeometry').outputs['Backfacing']
    silver = s.variant in ('olive', 'karo', 'primrose_tree')
    col = g.mix(col, (.41, .43, .32), g.math('MULTIPLY', back, .38 if silver else .085))
    g.put(g.bsdf.inputs['Base Color'], col)
    g.put(g.bsdf.inputs['Roughness'], .35 if s.leaf in ('oval', 'bronze', 'falcate') else .52)
    g.bump(relief, .00045)
    translucent = g.node('ShaderNodeBsdfTranslucent')
    g.put(translucent.inputs['Color'], col)
    mix = g.node('ShaderNodeMixShader')
    g.put(mix.inputs[0], .26)
    g.put(mix.inputs[1], g.bsdf.outputs[0])
    g.put(mix.inputs[2], translucent.outputs[0])
    g.put(g.nt.nodes['Material Output'].inputs['Surface'], mix.outputs[0])
    return mat
