//! Each authored level is a separate flat GLB. A tile owns its instances.
//! Bevy shares their handles, and frees a level when its last instance leaves.
use crate::stream::RETRY_S;
use bevy::{
    asset::RenderAssetUsages,
    gltf::{Gltf, GltfLoaderSettings, GltfMesh},
    prelude::*,
};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Level {
    pub file: String,
    pub bytes: u64,
    pub until_m: f32,
}

// Mesh handles alone do not keep the source GLB loaded for other instances.
// Despawning this level releases its share of the file.
#[derive(Component)]
struct DisplayedLevel {
    _file: Handle<Gltf>,
}

#[derive(Component)]
pub struct Instance {
    levels: Vec<(f32, String)>,
    /// What the model fills in its own frame. A landmark is as near as its nearest part.
    bounds: [Vec3; 2],
    shown: Option<(usize, Entity)>,
    pending: Option<(usize, Handle<Gltf>, Option<f32>)>,
}

impl Instance {
    pub fn new(levels: &[(f32, String)], bounds: [Vec3; 2], farther: f32) -> Self {
        Self {
            levels: levels.iter().map(|(m, path)| (m * farther, path.clone())).collect(),
            bounds,
            shown: None,
            pending: None,
        }
    }
    fn distance(&self, at: &GlobalTransform, viewer: Vec3) -> f32 {
        let p = at.affine().inverse().transform_point3(viewer);
        p.distance(p.clamp(self.bounds[0], self.bounds[1]))
    }
    pub fn loading(&self) -> bool {
        self.pending.is_some()
    }
    fn wanted(&self, distance: f32) -> Option<usize> {
        if let Some((i, _)) = self.shown {
            // Avoid repeated fetches when walking along a boundary.
            if distance <= self.levels[i].0 * 1.05 && (i == 0 || distance > self.levels[i - 1].0 * 0.95) {
                return Some(i);
            }
        }
        self.levels.iter().position(|(end, _)| distance <= *end)
    }
}

pub fn select(
    mut commands: Commands,
    cameras: Query<&GlobalTransform, With<Camera3d>>,
    mut placed: Query<(Entity, &GlobalTransform, &mut Instance)>,
    server: Res<AssetServer>,
    files: Res<Assets<Gltf>>,
    meshes: Res<Assets<GltfMesh>>,
    submitted: Option<Res<crate::upload::Submitted>>,
    time: Res<Time>,
) -> Result {
    for (parent, at, mut instance) in &mut placed {
        // Its place in the world is worked out at the end of the frame it was made in.
        if instance.is_added() {
            continue;
        }
        let distance = cameras
            .iter()
            .map(|c| instance.distance(at, c.translation()))
            .fold(f32::INFINITY, f32::min);
        let Some(i) = instance.wanted(distance) else {
            instance.pending = None;
            if let Some((_, old)) = instance.shown.take() {
                commands.entity(old).despawn();
            }
            continue;
        };
        if instance.shown.is_some_and(|(current, _)| current == i) {
            instance.pending = None;
            continue;
        }
        let path = instance.levels[i].1.clone();
        if instance.pending.as_ref().is_none_or(|(asking, _, _)| *asking != i) {
            let file = server
                .load_builder()
                .with_settings(|s: &mut GltfLoaderSettings| {
                    // The main memory keeps no copy of what is drawn.
                    s.load_meshes = RenderAssetUsages::RENDER_WORLD;
                    s.load_materials = RenderAssetUsages::RENDER_WORLD;
                })
                .load(path.clone());
            instance.pending = Some((i, file, None));
        }
        let (_, handle, failed) = instance.pending.as_mut().unwrap();
        if !server.is_loaded_with_dependencies(&*handle) {
            if server.load_state(&*handle).is_failed() {
                let now = time.elapsed_secs();
                let since = failed.get_or_insert_with(|| {
                    error!("failed to load structure {path}, retrying in {RETRY_S}s");
                    now
                });
                if now - *since > RETRY_S {
                    server.reload(path);
                    *failed = None;
                }
            }
            continue;
        }
        let file = files.get(&*handle).ok_or("missing structure file")?;
        let [mesh] = file.meshes.as_slice() else {
            return Err(format!("{path}: expected one structure mesh").into());
        };
        let parts = &meshes.get(mesh).ok_or("missing structure mesh")?.primitives;
        if parts.is_empty() || parts.len() != file.materials.len() {
            return Err(format!("{path}: expected one primitive per material").into());
        }
        // On touch the file can be loaded several frames before its meshes reach
        // the GPU. A mesh spawned in that gap can stay invisible indefinitely.
        // The upload queue takes the images of the file before its meshes.
        if submitted.as_ref().is_some_and(|s| parts.iter().any(|p| !s.meshes.contains(&p.mesh.id()))) {
            continue;
        }
        // Keep the old level visible until its replacement and textures are ready.
        let child = commands
            .spawn((
                DisplayedLevel { _file: handle.clone() },
                Transform::default(),
                Visibility::default(),
                ChildOf(parent),
            ))
            .id();
        for (j, part) in parts.iter().enumerate() {
            let material: Handle<StandardMaterial> = server
                .get_handle(format!("{path}#Material{j}/std"))
                .ok_or_else(|| format!("{path}: missing material {j}"))?;
            commands.spawn((Mesh3d(part.mesh.clone()), MeshMaterial3d(material), ChildOf(child)));
        }
        if let Some((_, old)) = instance.shown.replace((i, child)) {
            commands.entity(old).despawn();
        }
        instance.pending = None;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_landmark_is_as_near_as_its_nearest_part_and_a_kiosk_as_its_middle() {
        let levels = [(40.0, "near".to_owned()), (200.0, "far".to_owned())];
        let tower = Instance::new(&levels, [Vec3::new(0.0, -3.0, -50.0), Vec3::new(60.0, 260.0, 0.0)], 1.0);
        // Turned a quarter to the left: its width runs along -Z.
        let at = GlobalTransform::from(
            Transform::from_xyz(100.0, 10.0, 0.0).with_rotation(Quat::from_rotation_y(std::f32::consts::FRAC_PI_2)),
        );
        let seen = |x, y, z| tower.distance(&at, Vec3::new(x, y, z));
        assert!((seen(75.0, 12.0, -90.0) - 30.0).abs() < 1e-3);
        assert_eq!(tower.wanted(seen(75.0, 12.0, -90.0)), Some(0));
        assert!((seen(75.0, 370.0, -30.0) - 100.0).abs() < 1e-3);
        let kiosk = Instance::new(&levels, default(), 1.0);
        assert!((kiosk.distance(&at, Vec3::new(130.0, 10.0, 0.0)) - 30.0).abs() < 1e-3);
    }

    #[test]
    fn a_landmark_just_placed_asks_for_the_level_of_where_it_stands() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, AssetPlugin::default(), TransformPlugin))
            .init_asset::<Gltf>()
            .init_asset::<GltfMesh>()
            .add_systems(Update, select);
        app.world_mut().spawn((Camera3d::default(), Transform::default()));
        app.update();
        let levels = [(40.0, "near.glb".to_owned()), (2000.0, "far.glb".to_owned())];
        let tower = app
            .world_mut()
            .spawn((Instance::new(&levels, default(), 1.0), Transform::from_xyz(500.0, 0.0, 0.0)))
            .id();
        let asked = [(); 3].map(|()| {
            app.update();
            app.world().get::<Instance>(tower).unwrap().pending.as_ref().map(|(i, ..)| *i)
        });
        assert_eq!(asked, [None, Some(1), Some(1)]);
    }
}
