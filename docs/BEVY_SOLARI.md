# Solari in the Bevy player

Solari is Bevy's experimental ray traced lighting. We tried it once in the
[Bevy player](../player/README.md), on 2026-12-22,
with `bevy_solari` 0.20.1 on an M1 Pro. The player keeps Bevy's standard
renderer. The marks in brackets are those of [LEARNINGS.md](LEARNINGS.md).

## What we found

### It runs on an M1 Pro, about ten times slower

One downtown street, 800 × 450, the same view in both renderers:

| Renderer | Mean frame time |
|---|---|
| Standard | 25 ms |
| Solari, settings reduced as below | 250 ms |

These are single runs on a machine busy with other work, with 240 frames
timed for the standard renderer and 20 for Solari. Read them as a ratio, not
as a benchmark. The M1 Pro supports ray queries but has no ray tracing
hardware. Newer chips are not measured. [measured by the author]

### The bounced light is real, and it needs its own balance

Corners and undersides darken by themselves, with no ambient occlusion pass.
Shade came out too dark and too blue beside the standard renderer, and grain
stayed visible. Exposure and sky strength had one quick pass, so this is not
the best Solari can look. The two pictures also differ in exposure. No street
photograph was compared. [measured by the author, one view]

That the blue comes from the sky's light outweighing warm light bounced off
the street is a guess. [hypothesis]

### Its denoiser needs an NVIDIA card

The only one offered is DLSS Ray Reconstruction. On a Mac, temporal
antialiasing and Solari's own sample reuse have to hide the grain. [read]

### It does not make leaves translucent

Rays treat all geometry as opaque: no cut-out, no blending, no transmission.
A leaf card blocks light as a whole card. The standard renderer's
`diffuse_transmission` already lets sun through leaves. [read]

### Meshes it cannot use are skipped without a word

A mesh must be an indexed triangle list with 32-bit indices and exactly
positions, normals, one set of texture coordinates and tangents. One more
attribute, such as vertex colours, leaves it out of every ray. [read]

### Textures scaled by the material are sampled at the wrong scale

Rays ignore `uv_transform`, which our façade materials use, and always read
the largest mip level. Bounced light from those walls therefore uses the
wrong part of the texture. We did not correct this. [read]

### Rays ignore levels of detail

Visibility ranges do not apply to ray geometry, so every level of a tree
would cast its shadow at once. Give rays one mesh per object. Remove
`RaytracingMesh3d` from hidden tiles for the same reason. [read]

### It asks for more samplers than an M1 or M2 can bind

It reserves 5,000 textures with a sampler each. Metal, through `wgpu-hal`
30.0.2, allows 1,024 on these chips. We lowered `MAX_TEXTURE_COUNT` in
`scene/binder/assets.rs` to 1,000 in a local copy before the first run, so
the failure itself was not seen. A scene with more textures loses the rest.
[read]

## What the trial changed

For whoever tries again:

- Added `SolariPlugins`; `SolariLighting` and storage use of the main texture
  on the camera; `RaytracingMesh3d` on what rays should meet.
- Turned off shadow maps, contact shadows, ambient occlusion and the fixed
  ambient light, which stand in for what Solari computes.
- Dimmed the sun by hand for the air, on the assumption that Solari does not
  apply the atmosphere to it.
- Raised the sky's light from 0.35 to 1.25. The 0.35 stood in for buildings
  hiding the sky.
- Reduced the work: one light sample instead of eight and four, two bounces
  instead of three, `restir` on, 15,000 cache updates instead of 40,000. With the
  default counts, a 1600 × 900 run gave no picture within its one minute.
- Gave coloured meshes a second copy without colours, and clear glass no ray
  geometry, so that light passes through it.

## When to look again

On a machine with ray tracing hardware, or when Solari gains a denoiser that
runs on Metal or tests transparency along rays. Not tried: its reference path
tracer, which might serve for still pictures to judge the standard renderer
by.
