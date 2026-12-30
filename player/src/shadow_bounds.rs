//! Fit only the culling planes to the part of each shadow map sampled by the camera.
//! Keep the stable projection, resolution and depth bounds used for rendering.
use bevy::{
    camera::primitives::CascadesFrusta,
    light::{CascadeShadowConfig, Cascades},
    math::Vec3A,
    prelude::*,
    shape::HalfSpace,
};

pub fn fit(
    views: Query<(&GlobalTransform, &Projection)>,
    mut lights: Query<(&DirectionalLight, &CascadeShadowConfig, &Cascades, &mut CascadesFrusta)>,
) {
    for (light, config, cascades, mut frusta) in &mut lights {
        if !light.shadow_maps_enabled {
            continue;
        }
        for (view, planes) in &mut frusta.frusta {
            let Ok((camera, projection)) = views.get(*view) else {
                continue;
            };
            let Projection::Perspective(_) = projection else {
                continue;
            };
            let Some(slices) = cascades.cascades.get(view) else {
                continue;
            };
            let mut near = config.minimum_distance;
            for ((frustum, slice), &far) in planes.iter_mut().zip(slices).zip(&config.bounds) {
                let corners = projection
                    .get_frustum_corners(-near, -far)
                    .map(|p| camera.affine().transform_point3a(p));
                near = far * (1.0 - config.overlap_proportion);
                // Allow for normal bias, shadow filtering and temporal jitter.
                let padding = (16.0 + light.shadow_normal_bias.abs()) * slice.texel_size;
                for side in &mut frustum.half_spaces[..4] {
                    tighten(side, &corners, padding);
                }
            }
        }
    }
}

// A directional shadow ray runs parallel to all four side planes. Its caster
// can be outside the view and arbitrarily far toward the sun.
fn tighten(side: &mut HalfSpace, corners: &[Vec3A; 8], padding: f32) {
    let normal = side.normal();
    let min = corners.iter().map(|&p| normal.dot(p)).fold(f32::INFINITY, f32::min);
    let d = padding - min;
    if d < side.d() {
        *side = HalfSpace::new(Vec3::from(normal).extend(d));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserve_offscreen_casters_and_filter_margin() {
        let mut side = HalfSpace::new(Vec4::new(1., 0., 0., 100.));
        let mut corners = [Vec3A::ZERO; 8];
        corners[7] = Vec3A::new(-15., 2., 4.);
        tighten(&mut side, &corners, 2.);
        let inside = |p: Vec3A| side.normal().dot(p) + side.d() >= 0.;
        assert!(inside(Vec3A::new(-17., 2., 1000.)));
        assert!(!inside(Vec3A::new(-18., 2., 1000.)));
        tighten(&mut side, &corners, 3.);
        assert_eq!(side.d(), 17.);
    }
}
