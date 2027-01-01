// Wind waves on open water, and ripples on small water.
//
// One baked tile of looping waves (tools/street-study/waves.mjs) plays at six sizes, each turned a
// little off the wind and run at deep-water speed. The loops divide the hour at which Bevy's clock
// starts over, so the waves never jump. Slope that distance averages away becomes roughness and a
// lean toward the eye, so that far water turns to a sheen and does not shimmer.
//
// The sky's reflection is Bevy's own. The sun is lit here: its glitter takes all of the averaged
// slope, the sky's reflection only a little of it.

import bevy_pbr::render::{
    forward_io::{VertexOutput, FragmentOutput},
    mesh_view_bindings::{globals, lights, view},
    pbr_fragment::pbr_input_from_standard_material,
    pbr_functions::{apply_pbr_lighting, main_pass_post_lighting_processing},
    shadows::fetch_directional_shadow,
};
@if(ATMOSPHERE)
import bevy_pbr::{
    atmosphere::functions::{calculate_visible_sun_ratio, clamp_to_surface},
    render::pbr_lighting::sample_transmittance_lut,
};
@if(ATMOSPHERE)
import bevy_pbr::render::mesh_view_bindings::atmosphere;

struct Water {
    // Metres from a fixed place to the scene's origin, which moves with the viewer.
    offset: vec2<f32>,
    // Height of open water.
    level: f32,
}

@group(constants::MATERIAL_BIND_GROUP) @binding(100) var<uniform> water: Water;
@group(constants::MATERIAL_BIND_GROUP) @binding(101) var waves: texture_2d_array<f32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(102) var wave_sampler: sampler;

const PI = 3.14159265;
const EARTH_M = 6371000.0;
// FRAMES and TEXELS are the bake's; so is the decoding of a slope, `(s - 0.5) * 6`.
const FRAMES = 64.0;
const TEXELS = 128.0;
const ANISOTROPY = 4.0;
// The waves run toward this bearing: a westerly.
const WIND_DEG = 80.0;
const LAYERS = 6;
const SIZE_M = array<f32, 6>(69.4, 36.0, 17.4, 9.0, 4.34, 2.25);
const LOOP_S = array<f32, 6>(20.0, 14.4, 10.0, 7.2, 5.0, 3.6);
const TURN = array<f32, 6>(0.0, -0.38, 0.26, -0.19, 0.42, -0.10);
const SHIFT = array<vec2<f32>, 6>(vec2(0.13, 0.71), vec2(0.47, 0.29), vec2(0.86, 0.05), vec2(0.31, 0.92), vec2(0.62, 0.44), vec2(0.08, 0.37));
const PHASE = array<f32, 6>(0.0, 0.37, 0.71, 0.13, 0.55, 0.91);
const SLOPE = array<f32, 6>(0.035, 0.065, 0.09, 0.095, 0.085, 0.075);
// How much of a layer's variance each smaller copy keeps: the bake prints it.
const KEPT = array<f32, 8>(1.0, 0.97, 0.86, 0.5469, 0.1313, 0.0066, 0.0026, 0.0008);
// Slope of ripples finer than any layer.
const MICRO = 0.06;
// Open water ahead of the wind, in metres: on the sea, and on a pond or a pool.
const FETCH_OPEN = 4096.0;
const FETCH_SMALL = 40.0;
const CALM = 0.3;
const CAP_M = 12.0;
const CAPS = 0.45;

const BODY = vec3<f32>(0.017, 0.042, 0.050);
const FOAM = vec3<f32>(0.710, 0.747, 0.710);

fn kept(lod: f32) -> f32 {
    let l = clamp(lod, 0.0, 7.0);
    let i = u32(l);
    return mix(KEPT[i], KEPT[min(i + 1u, 7u)], l - f32(i));
}

// From Dave Hoskins' "Hash without Sine", MIT: see LICENSE-ASSETS.md.
fn hash(p: vec2<f32>) -> f32 {
    var q = fract(p.xyx * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

fn wrap(x: f32, period: f32) -> f32 {
    return x - floor(x / period) * period;
}

// Smooth noise that repeats along x, so that its drift can start over. Gone to its mean where a pixel holds much of a cell.
fn patches(p: vec2<f32>, period: f32, cell: f32, pixel: f32) -> f32 {
    let i = floor(p);
    let f = p - i;
    let u = f * f * (3.0 - 2.0 * f);
    let a = wrap(i.x, period);
    let b = wrap(i.x + 1.0, period);
    let n = mix(mix(hash(vec2(a, i.y)), hash(vec2(b, i.y)), u.x), mix(hash(vec2(a, i.y + 1.0)), hash(vec2(b, i.y + 1.0)), u.x), u.y);
    return mix(n, 0.5, smoothstep(cell * 0.1, cell * 0.35, pixel));
}

// At most one breaking crest in each cell, at its own place, size and moment.
fn whitecap(down_wind: vec2<f32>, crest: f32) -> f32 {
    let p = down_wind / CAP_M - vec2(globals.time * 300.0 / 3600.0, 0.0);
    let cell = floor(p);
    let key = vec2(wrap(cell.x, 300.0), cell.y);
    let a = hash(key + vec2(31.7, -7.3));
    let b = hash(key + vec2(-13.1, 19.9));
    let c = hash(key + vec2(5.3, 41.1));
    let half_size = vec2(mix(0.8, 1.4, c), mix(1.8, 3.2, a)) / CAP_M;
    let away = (p - cell - vec2(0.3 + 0.4 * a, 0.3 + 0.4 * b)) / half_size;
    let life = fract(globals.time / 9.0 + b);
    let bloom = smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.15, 0.45, life));
    let shape = 1.0 - smoothstep(0.5, 1.0, length(away) + 0.45 * (0.5 - crest));
    return step(hash(key), CAPS) * bloom * shape;
}

@fragment
fn fragment(in: VertexOutput, @builtin(front_facing) is_front: bool) -> FragmentOutput {
    var pbr_input = pbr_input_from_standard_material(in, is_front);
    let here = in.world_position.xz;
    let plan = here + water.offset;
    let v = pbr_input.V;
    let dx = dpdx(here);
    let dy = dpdy(here);
    let pixel = max(length(dx), length(dy));
    let fine_pixel = max(pixel / ANISOTROPY, min(length(dx), length(dy)));

    // The scene is flat where the viewer is, and the Earth falls away from it. Farther off this is not exact
    // enough to tell a pond from the sea, and nobody else can.
    let height = in.world_position.y + dot(here, here) / (2.0 * EARTH_M);
    let open = max(1.0 - smoothstep(0.3, 1.0, abs(height - water.level)), smoothstep(10000.0, 20000.0, length(here)));
    let fetch = mix(FETCH_SMALL, FETCH_OPEN, open);

    let bearing = radians(WIND_DEG);
    let wind = vec2(sin(bearing), -cos(bearing));
    let wind_turn = atan2(wind.y, wind.x);
    let down_wind = vec2(dot(plan, wind), dot(plan, vec2(-wind.y, wind.x)));

    // Rougher and calmer water, drifting.
    let hour = globals.time / 3600.0;
    let g1 = patches(vec2(down_wind.x / 140.0 - hour * 64.0, down_wind.y / 140.0), 64.0, 140.0, pixel);
    let g2 = patches(vec2(down_wind.x / 47.0 - hour * 192.0, down_wind.y / 47.0 + 17.3), 192.0, 47.0, pixel);
    let g3 = patches(vec2(down_wind.x / 380.0 - hour * 24.0, down_wind.y / 380.0 + 5.1), 24.0, 380.0, pixel);
    let gust = mix(0.6, 1.3, g1 * 0.65 + g2 * 0.35);
    let ripple = mix(0.2, 1.8, smoothstep(0.15, 0.85, g3 * 0.55 + g1 * 0.45)) * mix(CALM, 1.0, 1.0 - exp(-fetch / 100.0));

    let micro = MICRO * MICRO * ripple;
    var slope = vec2(0.0);
    // Averaged away by the texture's own filter, and by a round pixel, which is what the sun's glitter spreads over.
    var lost = 0.0;
    var lost_round = 0.0;
    var crest = 0.0;
    for (var i = 0; i < LAYERS; i++) {
        let size = SIZE_M[i];
        let exposed = mix(CALM, 1.0, 1.0 - exp(-fetch / (25.0 * size)));
        let k = SLOPE[i] * exposed * select(1.0, gust, i >= 3);
        let keeps = kept(log2(max(fine_pixel * TEXELS / size, 1e-6)));
        lost += k * k * (1.0 - keeps);
        lost_round += k * k * (1.0 - kept(log2(max(pixel * TEXELS / size, 1e-6))));
        if keeps < 0.002 {
            continue;
        }
        let turn = wind_turn + TURN[i];
        let along = vec2(cos(turn), sin(turn));
        let across = vec2(-along.y, along.x);
        let uv = vec2(dot(plan, along), dot(plan, across)) / size + SHIFT[i];
        let uv_dx = vec2(dot(dx, along), dot(dx, across)) / size;
        let uv_dy = vec2(dot(dy, along), dot(dy, across)) / size;
        let frame = fract(globals.time / LOOP_S[i] + PHASE[i]) * FRAMES;
        let first = floor(frame);
        let s = mix(
            textureSampleGrad(waves, wave_sampler, uv, i32(first) % 64, uv_dx, uv_dy),
            textureSampleGrad(waves, wave_sampler, uv, (i32(first) + 1) % 64, uv_dx, uv_dy),
            frame - first,
        );
        let t = (s.rg - 0.5) * 6.0;
        slope += k * (t.x * along + t.y * across);
        crest = max(crest, select(0.0, s.a, i >= 3));
    }
    var n = normalize(vec3(-slope.x, 1.0, -slope.y));
    // Seen low, facets that face the eye fill more of each pixel, and mirror higher, bluer sky.
    let toward = normalize(v.xz + vec2(1e-6, 0.0));
    n = normalize(n + vec3(toward.x, 0.0, toward.y) * 0.9 * sqrt(lost) * (1.0 - smoothstep(0.05, 0.6, v.y)));
    n = normalize(n + max(0.0, 0.05 - dot(n, v)) * v);

    let gusting = smoothstep(0.85, 1.15, gust);
    let seen = 1.0 - smoothstep(0.35, 0.8, fine_pixel);
    let foam = 0.85 * open * gusting * seen * whitecap(down_wind, crest);

    // Bevy takes the fourth root of the slope's variance as roughness.
    let roughness = mix(sqrt(sqrt(clamp(0.0012 * ripple + 0.05 * (micro + lost), 0.0002, 0.25))), 0.8, foam);
    let body = mix(BODY, FOAM, foam);
    pbr_input.material.base_color = vec4(body, 1.0);
    pbr_input.material.perceptual_roughness = roughness;
    pbr_input.N = n;
    // The sky and what the ground throws back. The sun comes below.
    pbr_input.directional_shadow_factor = 0.0;
    var colour = apply_pbr_lighting(pbr_input);

    let sun = &lights.directional_lights[0];
    let l = (*sun).direction_to_light;
    let view_z = dot(vec4(view.view_from_world[0].z, view.view_from_world[1].z, view.view_from_world[2].z, view.view_from_world[3].z), in.world_position);
    let shadow = fetch_directional_shadow(0u, in.world_position, in.world_normal, view_z, in.position.xy);
    let h = normalize(v + l);
    let n_l = max(dot(n, l), 0.0);
    let n_v = max(dot(n, v), 1e-4);
    let n_h = max(dot(n, h), 0.0);
    let a2 = clamp(micro + lost_round, 0.0002, 0.25);
    let d = n_h * n_h * (a2 - 1.0) + 1.0;
    let spread = a2 / (PI * d * d);
    let seen_both = 0.5 / (n_l * sqrt(n_v * n_v * (1.0 - a2) + a2) + n_v * sqrt(n_l * n_l * (1.0 - a2) + a2) + 1e-5);
    let mirror = 0.02 + 0.98 * pow(1.0 - max(dot(l, h), 0.0), 5.0);
    let glint = n_l * spread * seen_both * mirror * mix(0.35, 1.0, smoothstep(0.0, 0.15, v.y)) * (1.0 - foam);
    // Light that enters the water depends on the sun's height, not on the ripples. A glint is held below a soft limit.
    let lit = body * max(l.y, 0.0) / PI + glint / (1.0 + glint / 2.0);
    var light = (*sun).color.rgb * shadow;
@if(ATMOSPHERE) {
    // As Bevy does for everything else: what the air leaves of the sun.
    let air = atmosphere;
    let p = clamp_to_surface(air, (air.world_to_atmosphere * vec4(in.world_position.xyz, 1.0)).xyz);
    let r = length(p);
    let height_of_sun = dot(l, p / r);
    light *= sample_transmittance_lut(r, height_of_sun) * calculate_visible_sun_ratio(air, r, height_of_sun, (*sun).sun_disk_angular_size);
}
    colour = vec4(colour.rgb + lit * light * view.exposure, 1.0);

    var out: FragmentOutput;
    out.color = main_pass_post_lighting_processing(pbr_input, colour);
    return out;
}
