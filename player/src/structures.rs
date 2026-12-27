//! Each authored level is a separate flat GLB. A tile owns its instances.
//! Bevy shares their handles, and frees a level when its last instance leaves.
use crate::stream::RETRY_S;
use bevy::{
    gltf::{Gltf, GltfMesh},
    prelude::*,
};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Level {
    pub file: String,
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
    shown: Option<(usize, Entity)>,
    pending: Option<(usize, Handle<Gltf>, Option<f32>)>,
}

impl Instance {
    pub fn new(levels: &[(f32, String)], farther: f32) -> Self {
        Self {
            levels: levels.iter().map(|(m, path)| (m * farther, path.clone())).collect(),
            shown: None,
            pending: None,
        }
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
    time: Res<Time>,
) -> Result {
    for (parent, at, mut instance) in &mut placed {
        let distance = cameras
            .iter()
            .map(|c| c.translation().distance(at.translation()))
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
            instance.pending = Some((i, server.load(path.clone()), None));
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
