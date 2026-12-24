//! Distances to the same indexed triangles as the picture, in each tile's frame.
use std::sync::Arc;

use bevy::{camera::primitives::Aabb, ecs::system::SystemParam, prelude::*};
use rapier3d::parry::{query::PointQuery, shape::Triangle};

use super::Film;
use crate::{debug::Debug, haze::Bank, look, street, tile::Surface};

#[derive(Component, Clone)]
pub struct Geometry(Arc<[Part]>);

struct Part {
    ground: bool,
    bounds: Aabb,
    points: Vec<Vec3>,
    indices: Vec<u32>,
}

#[derive(Default)]
struct Nearest {
    ground: Option<f32>,
    architecture: Option<f32>,
}

impl Geometry {
    // Ordinary tile meshes shed their CPU data on upload. Keep only the positions
    // and triangle indices needed by an inspection, including any overhangs.
    pub fn new<'a>(parts: impl IntoIterator<Item = (&'a Surface, &'a [Vec3], &'a [u32])>) -> Self {
        Self(
            parts
                .into_iter()
                .filter_map(|(surface, points, indices)| {
                    let ground = street::is_ground(&surface.name);
                    if !ground && !look::architecture(surface) {
                        return None;
                    }
                    Some(Part {
                        ground,
                        bounds: Aabb::enclosing(points)?,
                        points: points.to_vec(),
                        indices: indices.to_vec(),
                    })
                })
                .collect(),
        )
    }

    fn measure(&self, eye: Vec3, nearest: &mut Nearest) {
        for part in &*self.0 {
            let best = if part.ground {
                &mut nearest.ground
            } else {
                &mut nearest.architecture
            };
            let on_box = eye.clamp(part.bounds.min().into(), part.bounds.max().into());
            if best.is_some_and(|m| eye.distance(on_box) >= m) {
                continue;
            }
            for face in part.indices.as_chunks::<3>().0 {
                let triangle = Triangle::from(face.map(|i| part.points[i as usize]));
                let distance = triangle.distance_to_local_point(eye, true);
                if best.is_none_or(|m| distance < m) {
                    *best = Some(distance);
                }
            }
        }
    }
}

#[derive(SystemParam)]
pub(super) struct Inspector<'w, 's> {
    debug: Res<'w, Debug>,
    camera: Single<'w, 's, (&'static GlobalTransform, &'static Projection), With<Camera3d>>,
    tiles: Query<
        'w,
        's,
        (
            &'static Geometry,
            &'static GlobalTransform,
            &'static InheritedVisibility,
        ),
    >,
    haze: Query<'w, 's, &'static ViewVisibility, With<Bank>>,
}

impl Inspector<'_, '_> {
    pub(super) fn report(&self, film: &Film) {
        if !self.debug.camera {
            return;
        }
        let (camera, Projection::Perspective(lens)) = *self.camera else {
            unreachable!()
        };
        let mut nearest = Nearest::default();
        // A neighbour behind the camera counts too. Exclude hidden levels
        // retained in the streamer's cache, not surfaces outside the frustum.
        for (geometry, transform, shown) in &self.tiles {
            if shown.get() {
                geometry.measure(
                    transform.affine().inverse().transform_point3(camera.translation()),
                    &mut nearest,
                );
            }
        }
        let sample = serde_json::json!({
            "frame": film.index,
            "pose": film.route.sample(film.index),
            "vertical_fov_deg": lens.fov.to_degrees(),
            "aspect": lens.aspect_ratio,
            "ground_m": nearest.ground,
            "architecture_m": nearest.architecture,
            "haze_in_view": self.haze.iter().any(|v| v.get()),
        });
        println!("CAMERA {sample}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{film::Route, geo::Frame};
    use bevy::math::DVec2;

    #[test]
    fn the_camera_crosses_a_neighbouring_wall_between_keys_while_clearing_the_ground() {
        let route = Route::read(
            r#"[
            {"seconds":0,"lat":0,"lon":-0.00003,"height":4,"heading":90,"pitch":0},
            {"seconds":1,"lat":0,"lon": 0.00003,"height":4,"heading":90,"pitch":0}
        ]"#,
            60,
        )
        .unwrap();
        let frame = Frame::at(DVec2::ZERO);
        let ground = Surface {
            name: "terrain".into(),
            values: [0; 5],
        };
        let wall = Surface {
            name: "swatch_brick.0".into(),
            values: [0; 5],
        };
        let floor = [[-10., 0., -5.], [10., 0., -5.], [0., 0., 5.]].map(Vec3::from);
        let facade = [[0., 0., -5.], [0., 0., 5.], [0., 10., 0.]].map(Vec3::from);
        let indices = [0, 1, 2];
        let lot = Geometry::new([(&ground, &floor[..], &indices[..])]);
        let neighbour = Geometry::new([(&wall, &facade[..], &indices[..])]);
        let distances: Vec<_> = (0..route.frames)
            .map(|i| {
                let key = route.sample(i);
                let eye = frame.to_scene(DVec2::new(key.lon, key.lat), key.height);
                let mut nearest = Nearest::default();
                lot.measure(eye, &mut nearest);
                assert_eq!(nearest.architecture, None);
                neighbour.measure(eye, &mut nearest);
                assert!((nearest.ground.unwrap() - 4.).abs() < 0.00001);
                nearest.architecture.unwrap()
            })
            .collect();
        assert!(distances[0] > 3. && distances[59] > 3.);
        assert!(distances[30] < 0.00001);
    }
}
