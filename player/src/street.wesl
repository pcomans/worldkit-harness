// Worn ground: a tiling material over whatever the build made of asphalt, concrete,
// grass or soil, and on asphalt the tile's street map of paint and wear.
// It never moves an edge: what is road and what is sidewalk is the mesh's to say.

import bevy_pbr::render::pbr_bindings;
import bevy_pbr::render::mesh_view_bindings::view;
@if(SCREEN_SPACE_AMBIENT_OCCLUSION)
import bevy_pbr::render::mesh_view_bindings::screen_space_ambient_occlusion_texture;
@if(SCREEN_SPACE_AMBIENT_OCCLUSION)
import bevy_pbr::ssao::utils::ssao_multibounce;
import bevy_pbr::render::pbr_fragment::pbr_input_from_standard_material;
@if(PREPASS_PIPELINE)
import bevy_pbr::{
    prepass::io::{VertexOutput, FragmentOutput},
    deferred::functions::deferred_output,
};
@else
import bevy_pbr::render::{
    forward_io::{VertexOutput, FragmentOutput},
    pbr_functions::{apply_pbr_lighting, main_pass_post_lighting_processing},
};

// Where the tile lies on the plan that patterns are laid out on: see plan.rs.
struct Plan {
    // Its region, counted east and south, and what a region measures.
    region: vec2<i32>,
    size: vec2<f32>,
    // The tile's corner in the region.
    corner: vec2<f32>,
    // The plan's metres in one of the tile's, and in one of the region's, taken as a whole.
    scale: vec2<f32>,
    stretch: vec2<f32>,
}

struct Street {
    plan: Plan,
    // Linear colour and roughness the surface has on average.
    tint: vec4<f32>,
    // The texture's own average colour, and its size in metres.
    mean: vec4<f32>,
    // The tile's own, in metres.
    size: vec2<f32>,
    // Metres the paint distances span.
    reach: f32,
    layer: u32,
    // 1: this surface takes paint and wear. 2: it is cut into slabs. 3: it is grass. 4: other open ground.
    // 5: a rock face. 6: the floor of a wood. 7: earth with bushes or reeds in patches. 8: turf, short and even.
    // 9: ground the map says nothing about. 10: the same, with what is inferred of it in orange.
    // 11: the broken face of a bank on it. 12: land laid open, as for building. 13: a slope lined with concrete.
    kind: u32,
    mapped: u32,
}

@group(constants::MATERIAL_BIND_GROUP) @binding(100) var<uniform> street: Street;
@group(constants::MATERIAL_BIND_GROUP) @binding(101) var colour_layers: texture_2d_array<f32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(102) var ground_sampler: sampler;
@group(constants::MATERIAL_BIND_GROUP) @binding(103) var relief_layers: texture_2d_array<f32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(104) var paint_map: texture_2d_array<f32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(105) var paint_sampler: sampler;
@group(constants::MATERIAL_BIND_GROUP) @binding(106) var direction_map: texture_2d<f32>;

const WHITE = vec3<f32>(0.40, 0.40, 0.38);
const YELLOW = vec3<f32>(0.36, 0.19, 0.018);
// A sidewalk slab is three feet across.
const SLAB = 0.914;
// One repeat of the rock face.
const ROCK_M = 4.5;
// How deep its cracks and grain are drawn, against how deep the relief was made.
const ROCK_DEPTH = 1.5;

// The painted earth lies this high in its texture, and from its deepest to its highest is this many metres.
const EARTH_LEVEL: f32 = 0.65;
const EARTH_RELIEF: f32 = 0.05;
// The grass likewise, whose texture tells more of its height than the earth's does.
const GRASS_LEVEL: f32 = 0.4;
const GRASS_RELIEF: f32 = 0.35;
// How much height counts where two grounds meet, and how sharp the edge is.
const HEIGHT_COUNTS: f32 = 5.0;
const SHARP: f32 = 3.0;

// From 0 to 1, by chance. In whole numbers, which every machine works out alike: the same sum as `hash`
// in plan.rs, so that what grows there grows where the ground is green.
fn hash(cell: vec2<i32>) -> f32 {
    let c = vec2<u32>(cell);
    var h = (c.x * 0x9e3779b1u) ^ (c.y * 0x85ebca77u);
    h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
    h = (h ^ (h >> 12u)) * 0x297a2d39u;
    return f32((h ^ (h >> 15u)) >> 8u) / 16777216.0;
}

// Smooth noise, from 0 to 1, one bump to the unit, its cells counted on from `before`.
fn bumps(p: vec2<f32>, before: vec2<i32>) -> f32 {
    let f = fract(p);
    let i = vec2<i32>(floor(p)) + before;
    let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

// The same at a place on the plan, so many bumps to the region.
fn noise_of(p: vec2<f32>, laps: vec2<f32>, shift: i32) -> f32 {
    return bumps(p * laps / street.plan.size, street.plan.region * vec2<i32>(laps) + shift);
}

// The same, one bump to about `size` metres. Another `shift` gives another noise. The same sum as in plan.rs.
fn noise(p: vec2<f32>, size: f32, shift: i32) -> f32 {
    return noise_of(p, round(street.plan.size / size), shift);
}

// Patchy at several sizes at once. The same sum as in plan.rs.
fn stains(p: vec2<f32>, size: f32, shift: i32) -> f32 {
    let laps = round(street.plan.size / size);
    return noise_of(p, laps, shift) * 0.5 + noise_of(p, floor(laps * 2.7 + 0.75), shift + 17) * 0.3 + noise_of(p, floor(laps * 7.1 + 0.75), shift + 5) * 0.2;
}

// Turns a texture by 36.87 degrees. In fifths, so that one turned still fits into a region.
const TURNED = mat2x2<f32>(0.8, 0.6, -0.6, 0.8);

// About this size, but so that a texture fits a whole number of times into a region, turned or not.
fn snug(size: f32) -> vec2<f32> {
    return street.plan.size / (5.0 * round(street.plan.size / (5.0 * size)));
}

// The same for a texture on a face, where its height needs no fitting.
fn snug_on_face(size: f32) -> vec3<f32> {
    let flat = snug(size);
    return vec3<f32>(flat.x, size, flat.y);
}

// How far along a way a place on the plan lies, in steps of about `size` metres, and how many of them lie before
// its region. The way is in parts of 25, so that whole steps fit into a region.
struct Along {
    at: f32,
    before: i32,
}
fn along(p: vec2<f32>, way: vec2<i32>, size: f32) -> Along {
    let steps = vec2<i32>(round(street.plan.size / (25.0 * size))) * way;
    let before = street.plan.region * steps;
    return Along(dot(p / street.plan.size, vec2<f32>(steps)), before.x + before.y);
}

// Bare and trodden places in grass. The same sum as `worn` in verge.rs.
fn worn_ground(p: vec2<f32>) -> f32 {
    return smoothstep(0.70, 0.82, stains(p, 7.0, 0));
}

// Where ivy and shrubs grow on the floor of a wood, and bushes and reeds in the open. The same sum as `overgrown` in verge.rs.
fn overgrown(p: vec2<f32>) -> f32 {
    return smoothstep(0.34, 0.50, stains(p, 11.0, 60));
}

// How far ivy and brush cover a slope that is not mown, by the upward part of its normal. The same sum as `unmown` in verge.rs.
fn unmown(p: vec2<f32>, up: f32) -> f32 {
    let steep = 1.0 - smoothstep(0.55, 0.93, up);
    // On level ground the second argument to min is zero, whatever the stains.
    if steep == 0.0 {
        return 0.0;
    }
    return min(smoothstep(0.0, 0.3, steep + 2.0 * (stains(p, 6.0, 71) - 0.5)), smoothstep(0.0, 0.1, steep));
}

// How far ground that the map says nothing about is planted: it is too steep to be paved. The same sum as `planted` in verge.rs.
fn planted(p: vec2<f32>, up: f32) -> f32 {
    return smoothstep(0.0, 1.0, (0.985 - up) / 0.034 + 0.8 * (stains(p, 3.0, 113) - 0.5));
}

// How far weeds have taken bare land. The same sum as `weedy` in verge.rs.
fn weedy(p: vec2<f32>, up: f32) -> f32 {
    return smoothstep(0.68, 0.84, stains(p, 6.0, 151) + 1.6 * min(1.0 - up, 0.15)) * smoothstep(0.60, 0.75, up);
}

// The tracks of vehicles, all going about one way: how deep a place lies in one from 0 to 1, and which way
// the ground there faces, in the plan. Too far off to be told apart, they are gone. Inferred, like their ways.
fn tracks(p: vec2<f32>, way: vec2<i32>, chance: i32, pixel: f32) -> vec3<f32> {
    // They bend, and pass each other at any distance.
    let bend = 9.0 * (noise(p, 31.0, chance) - 0.5) + 2.0 * (noise(p, 9.0, chance) - 0.5);
    let side = vec2<i32>(-way.y, way.x);
    let across = along(p, side, 8.0);
    let place = across.at + bend / 8.0;
    let lane = vec2<i32>(i32(floor(place)) + across.before, chance);
    let middle = (fract(place) - 0.5) * 8.0 + 4.5 * (hash(lane) - 0.5);
    // Two wheels, 1.9 m apart.
    let wheel = abs(middle) - 0.95;
    let soft = max(0.10, pixel);
    let inside = 1.0 - smoothstep(0.20 - soft / 2.0, 0.20 + soft, abs(wheel));
    let down = along(p, way, 14.0);
    let faded = smoothstep(0.50, 0.85, bumps(vec2(hash(lane + 7), down.at), vec2(3 * lane.x + chance, down.before)));
    let depth = inside * faded * (1.0 - smoothstep(0.25, 0.70, pixel));
    // Its sides face its middle.
    let faces = -sign(middle) * clamp(wheel / 0.2, -1.0, 1.0) * depth;
    return vec3(depth, faces * vec2<f32>(side) / 25.0);
}

// How much of the ground is what covers `share` of it, where the two lie this high: what is deeper fills up
// first, and what stands out stays clear, so that the edge follows the stones and the blades.
fn prevails(share: f32, height: f32, other: f32) -> f32 {
    let mine = share * exp(HEIGHT_COUNTS * height);
    let theirs = (1.0 - share) * exp(HEIGHT_COUNTS * other);
    let most = max(mine, theirs);
    let a = pow(mine / most, SHARP);
    return a / (a + pow(theirs / most, SHARP));
}

// How far off the place lies that is seen here on bare earth, in metres of the plan: a stone hides what is
// behind it. One look at the height, from where the ray enters the relief, says how far down it goes
// ("parallax with offset limiting"). `pixel` ends it where it is too small to see.
fn seen(p: vec2<f32>, tile: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>, to_eye: vec3<f32>, normal: vec3<f32>, pixel: f32) -> vec2<f32> {
    let near_enough = 1.0 - smoothstep(0.012, 0.024, pixel);
    if near_enough == 0.0 {
        return vec2<f32>(0.0);
    }
    let up = dot(to_eye, normal);
    let slant = (to_eye - normal * up).xz / max(up, 0.3) * EARTH_RELIEF * near_enough;
    let top = p + slant * (1.0 - EARTH_LEVEL);
    let height = textureSampleGrad(colour_layers, ground_sampler, top / tile, 3u, dx / tile, dy / tile).a;
    return slant * (1.0 - EARTH_LEVEL - 0.8 * (1.0 - height));
}

// How much of a line of this half-width covers the pixel, by distance from it.
fn line(d: f32, half_width: f32, pixel: f32) -> f32 {
    return clamp((half_width - abs(d)) / pixel + 0.5, 0.0, 1.0) * min(1.0, 2.0 * half_width / pixel);
}

/// A ground texture at a place on a face, in metres, mixed with a larger copy so that no repeat shows.
fn upright(layers: texture_2d_array<f32>, layer: u32, tile: vec2<f32>, far: vec2<f32>, at: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32> {
    let near = textureSampleGrad(layers, ground_sampler, at / tile, layer, dx / tile, dy / tile);
    return mix(near, textureSampleGrad(layers, ground_sampler, at / far, layer, dx / far, dy / far), 0.45);
}

/// How much of a face is seen along x, y and z. Most of a face shows one or two of its sides.
fn sides(normal: vec3<f32>) -> vec3<f32> {
    let facing = max(normal * normal - 0.3, vec3<f32>(0.0));
    return facing / (facing.x + facing.y + facing.z);
}

/// The same on a face of any slope: seen from each side by how far it faces that way, so that it does not smear.
fn face(layer: u32, size: f32, normal: vec3<f32>, at: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>) -> vec4<f32> {
    let share = sides(normal);
    let tile = snug_on_face(size);
    let far = snug_on_face(size * 3.1);
    var seen = vec4<f32>(0.0);
    if share.x > 0.0 {
        seen += share.x * upright(colour_layers, layer, tile.zy, far.zy, at.zy, dx.zy, dy.zy);
    }
    if share.z > 0.0 {
        seen += share.z * upright(colour_layers, layer, tile.xy, far.xy, at.xy, dx.xy, dy.xy);
    }
    if share.y > 0.0 {
        seen += share.y * upright(colour_layers, layer, tile.xz, far.xz, at.xz, dx.xz, dy.xz);
    }
    return seen;
}

fn rock(normal: vec3<f32>, at: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>, grime: f32) -> vec3<f32> {
    let stone = face(5u, ROCK_M, normal, at, dx, dy);
    return stone.rgb * vec3<f32>(0.46, 0.39, 0.30) * mix(0.8, 1.15, grime) * mix(0.55, 1.2, stone.a);
}

/// Patchy on a face, whose level line goes along `way`: one patch to about `size` metres in width and height.
fn patches(p: vec3<f32>, way: vec2<i32>, size: vec2<f32>, shift: i32) -> f32 {
    let across = along(p.xz, way, size.x);
    return bumps(vec2<f32>(across.at, p.y / size.y), vec2<i32>(across.before, 0) + shift);
}

fn stains_on_face(p: vec3<f32>, way: vec2<i32>, size: vec2<f32>, shift: i32) -> f32 {
    return patches(p, way, size, shift) * 0.5 + patches(p, way, size / 2.7, shift + 17) * 0.3 + patches(p, way, size / 7.1, shift + 5) * 0.2;
}

/// Old concrete on a slope: patchy, and stained in thin streaks where rain has run down it for years.
fn lining(normal: vec3<f32>, at: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>, pixel: f32) -> vec3<f32> {
    // Which way the face looks, of four ways and their opposites: the streaks run down it, whichever it is.
    let looks = normal.xz / max(length(normal.xz), 1e-3);
    let ways = array<vec2<i32>, 4>(vec2(25, 0), vec2(20, 15), vec2(0, 25), vec2(-15, 20));
    var streak = 0.0;
    var patchy = 0.0;
    var all = 0.0;
    for (var i = 0u; i < 4u; i++) {
        let share = max(abs(dot(looks, vec2<f32>(ways[i]))) / 25.0 - 0.85, 0.0);
        if share > 0.0 {
            let level = vec2<i32>(-ways[i].y, ways[i].x);
            let shift = 31 * i32(i);
            // A streak starts somewhere on the face and thins out below.
            streak += share * smoothstep(0.48, 0.78, stains_on_face(at, level, vec2(0.55, 7.0), shift));
            patchy += share * stains_on_face(at, level, vec2(3.7, 2.9), shift + 90);
            all += share;
        }
    }
    all = max(all, 1e-3);
    // From afar no streak can be told from the next.
    let stained = mix(streak / all, 0.3, smoothstep(0.12, 0.6, pixel));
    let grain = face(street.layer, street.mean.w, normal, at, dx, dy).rgb / street.mean.rgb;
    let colour = street.tint.rgb * grain * grain * mix(0.62, 1.25, smoothstep(0.3, 0.7, patchy / all));
    return mix(colour, colour * vec3<f32>(0.42, 0.43, 0.44), 0.8 * stained);
}

/// Which way the relief on a face turns it, in the world. Each lean is across and up the picture
/// seen along that axis, as `face` lays it: across is z, x and x, up is y, north and y.
fn turned_by(share: vec3<f32>, along_x: vec2<f32>, along_y: vec2<f32>, along_z: vec2<f32>) -> vec3<f32> {
    return share.x * vec3<f32>(0.0, along_x.y, along_x.x)
        + share.y * vec3<f32>(along_y.x, 0.0, -along_y.y)
        + share.z * vec3<f32>(along_z.x, along_z.y, 0.0);
}

/// The cracks and grain of rock on a face of any slope, too fine for the ground's shape to hold.
fn cracks(normal: vec3<f32>, at: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>) -> vec3<f32> {
    let share = sides(normal);
    let tile = snug_on_face(ROCK_M);
    let far = snug_on_face(ROCK_M * 3.1);
    var leans = array<vec2<f32>, 3>();
    if share.x > 0.0 {
        leans[0] = upright(relief_layers, 5u, tile.zy, far.zy, at.zy, dx.zy, dy.zy).xy * 2.0 - 1.0;
    }
    if share.y > 0.0 {
        leans[1] = upright(relief_layers, 5u, tile.xz, far.xz, at.xz, dx.xz, dy.xz).xy * 2.0 - 1.0;
    }
    if share.z > 0.0 {
        leans[2] = upright(relief_layers, 5u, tile.xy, far.xy, at.xy, dx.xy, dy.xy).xy * 2.0 - 1.0;
    }
    return ROCK_DEPTH * turned_by(share, leans[0], leans[1], leans[2]);
}

// Across the lane, along the lane, in metres. Same order as details.py.
const STAMPS = array<vec2<f32>, 12>(
    vec2(0.84, 0.84), vec2(0.56, 0.84), vec2(1.62, 0.66), vec2(2.5, 2.6),
    vec2(1.36, 2.4), vec2(2.7, 3.6), vec2(1.4, 2.0), vec2(3.0, 3.0),
    vec2(2.0, 3.0), vec2(3.0, 3.0), vec2(3.0, 3.0), vec2(3.0, 3.0),
);

// The coarse grid only identifies the stamp. Sample its artwork at ground
// resolution even when the centre is over the edge of the neighbouring tile.
fn stamp(at: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>, pixel: f32) -> vec4<f32> {
    let dim = vec2<f32>(textureDimensions(pbr_bindings::emissive_texture));
    let cell = vec2<i32>(clamp(at * dim, vec2(0.0), dim - 1.0));
    let info = round(textureLoad(pbr_bindings::emissive_texture, cell, 0) * 255.0);
    let k = u32(info.r);
    if k == 0u || k > 12u || (street.kind != 1u && k != 3u && k != 1u) {
        return vec4(0.0);
    }
    let i = k - 1u;
    let turn = info.g * 6.2831853 / 256.0;
    let c = cos(turn);
    let s = sin(turn);
    let rotate = mat2x2<f32>(c, -s, s, c);
    let delta = (fract((at * street.size - info.ba / 32.0) / 8.0 + 0.5) - 0.5) * 8.0;
    let uv = (rotate * delta) / STAMPS[i] + 0.5;
    if any(uv < vec2(0.0)) || any(uv > vec2(1.0)) {
        return vec4(0.0);
    }
    let cell_origin = vec2<f32>(f32(i % 4u), f32(i / 4u));
    let size = STAMPS[i] * 4.0;
    let art = textureSampleGrad(pbr_bindings::base_color_texture, ground_sampler, (cell_origin + uv) / 4.0,
        (rotate * dx) / size, (rotate * dy) / size);
    let edge = min(uv, 1.0 - uv) * STAMPS[i];
    let fade = smoothstep(0.0, max(0.002, pixel), min(edge.x, edge.y));
    let pigment = select(1.0, 0.62, k >= 4u && k <= 6u);
    return vec4(art.rgb * pigment, art.a * fade * (1.0 - smoothstep(0.04, 0.18, pixel)));
}

@fragment
fn fragment(in: VertexOutput, @builtin(front_facing) is_front: bool) -> FragmentOutput {
    var pbr_input = pbr_input_from_standard_material(in, is_front);

    // Metres on the plan, from the region's corner: too large for exact differences, which the scene's own metres give.
    let plan = in.uv;
    let dx = dpdx(in.world_position.xz);
    let dy = dpdy(in.world_position.xz);
    let pixel = max(length(dx), length(dy));
    let rise = vec2<f32>(dpdx(in.world_position.y), dpdy(in.world_position.y));
    let level_ground = f32(in.world_normal.y > 0.7);

    // The same texture twice, turned and at another size, so that no repeat lines up.
    let tile = snug(street.mean.w);
    var shown = plan;
    // Rock has the earth's layer and paints over it.
    if street.layer == 3u && street.kind != 5u {
        shown += seen(plan, tile, dx, dy, normalize(view.world_position - in.world_position.xyz), normalize(in.world_normal), pixel);
    }
    let near = textureSampleGrad(colour_layers, ground_sampler, shown / tile, street.layer, dx / tile, dy / tile);
    let relief = textureSampleGrad(relief_layers, ground_sampler, shown / tile, street.layer, dx / tile, dy / tile);
    let wide_tile = snug(street.mean.w * 2.7);
    let wide = textureSampleGrad(colour_layers, ground_sampler, TURNED * (shown / wide_tile), street.layer, TURNED * dx / wide_tile, TURNED * dy / wide_tile);
    // Stains and fading over tens of metres.
    let broad = stains(plan, 9.0, 0);
    let grime = smoothstep(0.35, 0.65, stains(plan, 2.3, 40));

    let tone = mix(near.rgb, wide.rgb, 0.4) / street.mean.rgb;
    var colour = street.tint.rgb * tone * mix(0.84, 1.16, smoothstep(0.3, 0.7, broad));
    var roughness = clamp(street.tint.a + (relief.b - 0.5) * 0.25, 0.3, 1.0);

    var ruts = vec2<f32>(0.0);

    // The street map.
    let at = (in.uv - street.plan.corner) / (street.size * street.plan.scale);
    let known = f32(street.mapped != 0u) * level_ground;
    if street.kind == 1u {
        let map = vec4<f32>(
            textureSampleGrad(paint_map, paint_sampler, at, 0, dx / street.size, dy / street.size).rg,
            textureSampleGrad(paint_map, paint_sampler, at, 1, dx / street.size, dy / street.size).rg,
        );
        let edge = (map.b * 2.0 - 1.0) * 8.0;
        colour *= mix(1.0, map.a * 255.0 / 128.0, known);
        // Dust and leaf litter wash to the edge of the road.
        let gutter = known * step(0.0, edge) * (1.0 - smoothstep(0.1, 1.1, edge)) * grime
            // Far off, one texel holds the road and what lies beside it.
            * (1.0 - smoothstep(0.15, 0.6, pixel));
        colour = mix(colour, vec3<f32>(0.05, 0.044, 0.035), gutter * 0.55);
        // Paint wears first where the stones stand proud, and more in some places than in others.
        let worn = smoothstep(0.35, 0.75, (near.a - 0.5) * 3.0 + grime);
        let on_road = known * step(0.0, edge) * (1.0 - 0.75 * worn);
        // No wider than the distances reach: past that, bare road would count as part painted.
        let soft = clamp(pixel, 0.004, street.reach);
        let white = clamp((map.r * 2.0 - 1.0) * street.reach / soft + 0.5, 0.0, 1.0) * on_road;
        let yellow = clamp((map.g * 2.0 - 1.0) * street.reach / soft + 0.5, 0.0, 1.0) * on_road;
        let shade = mix(1.0, map.a * 255.0 / 128.0, 0.5) * mix(0.8, 1.1, near.a);
        colour = mix(colour, WHITE * shade, white);
        colour = mix(colour, YELLOW * shade, yellow);
        roughness = mix(roughness, 0.62, max(white, yellow));
    } else if street.kind == 2u {
        // Slabs follow the street.
        // Not blended: half way between two directions across the wrap is a quarter turn off.
        let texels = vec2<f32>(textureDimensions(direction_map));
        let texel = vec2<i32>(clamp(at * texels, vec2(0.0), texels - 1.0));
        let turn = textureLoad(direction_map, texel, 0).r * 255.0 / 256.0 * 3.14159265;
        let way = vec2<f32>(cos(turn), -sin(turn));
        // A slab keeps its size, wherever it is.
        let place = plan / street.plan.stretch;
        let q = vec2<f32>(dot(place, way), dot(place, vec2<f32>(-way.y, way.x))) / SLAB;
        let gap = (fract(q) - 0.5) * SLAB;
        let joint = known * max(line(abs(gap.x) - SLAB / 2.0, 0.006, max(pixel, 0.002)), line(abs(gap.y) - SLAB / 2.0, 0.006, max(pixel, 0.002)));
        let slab = fract(sin(dot(floor(q), vec2<f32>(12.9898, 78.233)) % 6283.0) * 43758.5);
        colour *= mix(1.0, mix(0.9, 1.07, slab), known) * (1.0 - 0.6 * joint);
        colour *= mix(0.82, 1.0, grime);
    } else if street.kind == 3u {
        // Soil shows where the grass is worn. It is dug, so its own height decides the ragged edge.
        let soil = textureSampleGrad(colour_layers, ground_sampler, plan / snug(2.6), 3u, dx / 2.6, dy / 2.6);
        let bare = prevails(worn_ground(plan), soil.a - EARTH_LEVEL, (near.a - GRASS_LEVEL) * GRASS_RELIEF);
        colour = mix(colour, soil.rgb * vec3<f32>(0.172, 0.126, 0.082), bare);
    } else if street.kind == 6u {
        // Leaves lie deeper in some places, and elsewhere the dark earth shows between them.
        colour *= mix(0.62, 1.12, smoothstep(0.30, 0.62, stains(plan, 3.1, 11)));
        // Under the ivy, and in its place where the leaves are too far off to be drawn.
        let green = textureSampleGrad(colour_layers, ground_sampler, TURNED * (plan / snug(1.9)), 2u, TURNED * dx / 1.9, TURNED * dy / 1.9);
        let grown = smoothstep(0.35, 0.65, overgrown(plan) + (0.5 - near.a) * 0.5);
        // From afar it is dark, with lighter humps, and no lawn.
        let humps = smoothstep(0.32, 0.68, stains(plan, 1.3, 23));
        let leafy = green.rgb * vec3<f32>(0.115, 0.145, 0.115) * mix(0.45, 1.4, humps);
        colour = mix(colour, leafy, grown * 0.85);
    } else if street.kind == 7u {
        // Dry grass between, and the green of the bushes or reeds in their place where they are too far
        // off to be drawn.
        let grass = textureSampleGrad(colour_layers, ground_sampler, TURNED * (plan / snug(2.3)), 2u, TURNED * dx / 2.3, TURNED * dy / 2.3);
        let thin = worn_ground(plan) + (0.5 - near.a) * 0.6;
        colour = mix(colour, grass.rgb * street.tint.rgb * vec3<f32>(6.2, 4.2, 6.5), 0.7 * (1.0 - smoothstep(0.1, 0.6, thin)));
        let grown = smoothstep(0.35, 0.65, overgrown(plan) + (0.5 - near.a) * 0.5);
        let humps = smoothstep(0.32, 0.68, stains(plan, 1.7, 23));
        colour = mix(colour, grass.rgb * vec3<f32>(0.20, 0.20, 0.20) * mix(0.5, 1.35, humps), grown * 0.85);
    } else if street.kind == 12u {
        // Packed pale by what drives over it, and dark where it was dug or lies damp, its hollows first.
        let dug = smoothstep(0.50, 0.66, stains(plan, 17.0, 201) + (EARTH_LEVEL - near.a) * 0.15);
        colour *= mix(vec3<f32>(1.12, 1.12, 1.12), vec3<f32>(0.60, 0.58, 0.58), dug);
        colour *= mix(vec3<f32>(1.0), vec3<f32>(0.80, 0.80, 0.86), smoothstep(0.42, 0.62, stains(plan, 41.0, 83)));
        let one = tracks(plan, vec2(20, 15), 5, pixel);
        let other = tracks(plan, vec2(-7, 24), 40, pixel);
        let driven = (one + other) * level_ground;
        // The ground's bitangent points north, against z.
        ruts = vec2(driven.y, -driven.z);
        colour *= 1.0 - 0.20 * min(driven.x, 1.0);
        // Weeds, most of them dry, thinning out into single tufts.
        let weeds = weedy(plan, in.world_normal.y);
        if weeds > 0.0 {
            let tufts = 0.9 * (noise(plan, 1.0 / 1.9, 0) - 0.5) + 0.7 * (noise(plan, 1.0 / 5.3, 0) - 0.5);
            let grass = textureSampleGrad(colour_layers, ground_sampler, TURNED * (plan / snug(1.9)), 2u, TURNED * dx / 1.9, TURNED * dy / 1.9);
            let dry = smoothstep(0.1, 0.6, noise(plan, 5.3, 7));
            let green = grass.rgb * mix(vec3<f32>(0.40, 0.33, 0.36), vec3<f32>(0.82, 0.47, 0.70), dry) * mix(0.8, 1.15, grime);
            colour = mix(colour, green, prevails(clamp(weeds + tufts * min(1.0, 4.0 * weeds), 0.0, 1.0), (grass.a - GRASS_LEVEL) * GRASS_RELIEF, near.a - EARTH_LEVEL) * 0.85);
        }
    } else if street.kind == 8u {
        // Too short for its blades to be told apart: only their grain.
        let grain = textureSampleGrad(colour_layers, ground_sampler, TURNED * (plan / snug(0.8)), 2u, TURNED * dx / 0.8, TURNED * dy / 0.8);
        let broad_tone = mix(0.90, 1.10, smoothstep(0.3, 0.7, broad));
        colour = street.tint.rgb * broad_tone * mix(vec3<f32>(1.0), grain.rgb / street.mean.rgb, 0.35);
    }

    if known > 0.0 && pixel < 0.18 {
        let ink = stamp(at, dx, dy, pixel);
        colour = mix(colour, ink.rgb * mix(0.72, 1.0, near.a), ink.a);
        roughness = mix(roughness, 0.62, ink.a);
    }

    // The bumps are laid from above, and would smear down a rock face.
    var bumpy = 0.8;
    var lean = vec3<f32>(0.0);
    let on_face = vec3<f32>(plan.x, -in.world_position.y, plan.y);
    let face_dx = vec3<f32>(dx.x, -rise.x, dx.y);
    let face_dy = vec3<f32>(dy.x, -rise.y, dy.y);
    // Too steep to be paved or mown: a bank of rock and earth.
    let bank = select(unmown(plan, in.world_normal.y), 1.0, street.kind == 11u);
    var garden = 0.0;
    if street.kind == 9u || street.kind == 10u {
        garden = planted(plan, in.world_normal.y);
    }
    if street.kind == 9u && garden > 0.0 {
        // Long grass, in places green and in places dry, and earth where it is worn, as under a lawn.
        let grass = textureSampleGrad(colour_layers, ground_sampler, TURNED * (plan / snug(1.9)), 2u, TURNED * dx / 1.9, TURNED * dy / 1.9);
        let dry = smoothstep(0.3, 0.7, noise(plan, 5.3, 7));
        let green = grass.rgb * mix(vec3<f32>(0.27, 0.28, 0.27), vec3<f32>(0.474, 0.302, 0.448), dry) * mix(0.8, 1.15, grime);
        let soil = textureSampleGrad(colour_layers, ground_sampler, plan / snug(2.6), 3u, dx / 2.6, dy / 2.6);
        let bare = prevails(worn_ground(plan), soil.a - EARTH_LEVEL, (grass.a - GRASS_LEVEL) * GRASS_RELIEF);
        colour = mix(colour, mix(green, soil.rgb * vec3<f32>(0.172, 0.126, 0.082), bare), garden);
        roughness = mix(roughness, 0.95, garden);
    }
    if street.kind == 5u {
        let flat = normalize(cross(dpdx(in.world_position.xyz), dpdy(in.world_position.xyz)));
        colour = rock(flat, on_face, face_dx, face_dy, grime);
        roughness = 0.93;
        bumpy = 0.0;
        lean = cracks(flat, on_face, face_dx, face_dy);
    } else if street.kind == 13u {
        colour = lining(normalize(in.world_normal), on_face, face_dx, face_dy, pixel);
        bumpy = 0.0;
    } else if street.kind == 10u {
        colour = mix(colour, vec3<f32>(1.0, 0.21586, 0.0), max(bank, garden));
    } else if (street.kind == 3u || street.kind == 9u || street.kind == 11u) && bank > 0.0 {
        // Green where ivy and shrubs stand, and bare between them and where it is steepest.
        let normal = normalize(in.world_normal);
        let around = on_face.xz + on_face.y * vec2<f32>(0.6, -0.8);
        var holds = overgrown(plan) * smoothstep(0.30, 0.55, normal.y);
        var low = 0.5;
        if street.kind != 3u {
            // Unmapped, weeds hold on between them too: about two parts green for one that is bare, as aerial
            // photos show such ground among houses.
            holds = max(holds, smoothstep(0.15, 0.70, normal.y) + 1.6 * (stains(around, 3.7, 31) - 0.5));
            // Its texture lies higher.
            low = 0.62;
        }
        let grown = smoothstep(0.4, 0.6, holds + (low - near.a) * 0.4);
        var face_colour = vec3<f32>(0.0);
        if grown < 1.0 {
            face_colour = rock(normal, on_face, face_dx, face_dy, grime);
        }
        if grown > 0.0 {
            let leaves = face(2u, 1.9, normal, on_face, face_dx, face_dy).rgb;
            let humps = smoothstep(0.2, 0.8, noise(around, 1.3, 23));
            // Some of it green, some of it dry.
            let dry = smoothstep(0.3, 0.7, noise(around, 5.3, 7));
            let leafy = leaves * mix(vec3<f32>(0.125, 0.150, 0.115), vec3<f32>(0.30, 0.20, 0.20), dry) * mix(0.5, 1.35, humps);
            face_colour = mix(face_colour, leafy, grown);
        }
        colour = mix(colour, face_colour, bank);
        roughness = mix(roughness, 0.94, bank);
        bumpy *= 1.0 - bank;
    }

    pbr_input.material.base_color = vec4<f32>(colour, 1.0);
    pbr_input.material.perceptual_roughness = roughness;
@if(SCREEN_SPACE_AMBIENT_OCCLUSION) {
    // StandardMaterial computed the bounced light with the atlas at the
    // mesh UVs. Use the finished ground colour so the grid cannot tint shadows.
    let texel = vec2<i32>(in.position.xy - view.viewport.xy);
    let ao = textureLoad(screen_space_ambient_occlusion_texture, texel, 0).r;
    pbr_input.diffuse_occlusion = ssao_multibounce(ao, colour);
}
    let tangent = normalize(in.world_tangent.xyz);
    let bitangent = cross(in.world_normal, tangent) * in.world_tangent.w;
    let bump = (relief.xy * 2.0 - 1.0) * bumpy + ruts * 0.35;
    pbr_input.N = normalize(in.world_normal + tangent * bump.x + bitangent * bump.y + lean);

@if(PREPASS_PIPELINE)
    let out = deferred_output(in, pbr_input);
@if(!PREPASS_PIPELINE)
    var out: FragmentOutput;
@if(!PREPASS_PIPELINE)
    out.color = apply_pbr_lighting(pbr_input);
@if(!PREPASS_PIPELINE)
    out.color = main_pass_post_lighting_processing(pbr_input, out.color);
    return out;
}
